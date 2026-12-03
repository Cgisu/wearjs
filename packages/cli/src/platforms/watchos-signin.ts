/**
 * Swift source of the SignIn plugin on watchOS, generated into the shell only
 * when `capabilities.signIn` is on: Sign in with Apple through
 * ASAuthorizationController (only with `watchos.signInWithApple`, which also
 * adds the entitlement) and OAuth 2 with PKCE through ASWebAuthenticationSession
 * on the watch. Results carry credentials; nothing in this file prints them.
 */

export const wearSignInSwift = (signInWithApple: boolean): string => `import AuthenticationServices
import CryptoKit
import Foundation
import Security

/// The calls of the SignIn plugin (@wearjs/plugin-sign-in). All state is
/// touched on the main queue.
///
/// One Apple sign-in and one web sign-in at a time. Every call settles once:
/// an Apple request is matched to its call by its controller, a web session by
/// a token, so a late callback for a request that a reload dropped finds
/// nothing to settle. Tokens, codes and the PKCE verifier only travel in the
/// call's result; nothing here prints or stores them.
final class WearSignIn: NSObject, ASAuthorizationControllerDelegate, @unchecked Sendable {
  static let shared = WearSignIn()

  /// Whether the watch app carries the Sign in with Apple entitlement
  /// (wear.config.json watchos.signInWithApple).
  static let appleEnabled = ${signInWithApple ? 'true' : 'false'}

  static let maxIdLength = 256
  /// Bytes of randomness in the PKCE verifier (43 characters) and the state.
  static let verifierBytes = 32
  static let stateBytes = 16
  /// The longest OAuth error code passed on in a message.
  static let maxErrorLength = 100
  /// ASAuthorizationError.unknown: the app has no Sign in with Apple
  /// entitlement, or the App ID lacks the capability ("Sign Up Not Completed").
  static let authorizationUnknown = 1000
  /// ASAuthorizationError.canceled.
  static let authorizationCanceled = 1001
  /// ASWebAuthenticationSessionError.canceledLogin.
  static let webCanceled = 1

  static func cancelled(_ method: String) -> String { "SignIn.\\(method) failed: cancelled" }
  static func inProgress(_ method: String) -> String {
    "SignIn.\\(method) failed: a sign-in is already in progress"
  }
  static func notSetUp(_ method: String) -> String {
    "SignIn.\\(method) failed: Sign in with Apple is not set up for this app (set \\"watchos.signInWithApple\\": true in wear.config.json, run wear sync, and give the App ID the Sign in with Apple capability)"
  }
  static func invalid(_ method: String) -> String { "SignIn.\\(method) failed: invalid arguments" }
  static func failed(_ method: String, code: Int) -> String { "SignIn.\\(method) failed: error \\(code)" }
  static let passwordNotAvailable = "SignIn.signInWithPassword failed: not available on watchOS"
  static let needsCallbackScheme = "SignIn.signInWithWeb needs callbackScheme on watchOS"
  static let noIdToken = "SignIn.signInWithPlatform failed: the credential has no identity token"
  static let stateMismatch = "SignIn.signInWithWeb failed: the state in the response does not match"
  static let noCode = "SignIn.signInWithWeb failed: the response has no code"
  static let notOpened = "SignIn.signInWithWeb failed: the sign-in page could not be opened"
  static let noRandom = "SignIn.signInWithWeb failed: no secure random numbers"
  static func webError(_ error: String) -> String { "SignIn.signInWithWeb failed: \\(error)" }

  private struct Pending {
    let token: Int
    let complete: (String?, String?) -> Void
  }

  private var appleCall: (controller: ASAuthorizationController, complete: (String?, String?) -> Void)?
  private var webCall: Pending?
  private var webSession: ASWebAuthenticationSession?
  private var nextToken = 0
  private var revokedObserver: NSObjectProtocol?
  private var onRevoked: (() -> Void)?

  static func json(_ object: [String: Any]) -> String {
    (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }

  // MARK: - pure helpers

  static func base64URL(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  /// \`count\` bytes from the system's secure random source, base64url-encoded.
  static func random(_ count: Int) -> String? {
    var bytes = [UInt8](repeating: 0, count: count)
    guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { return nil }
    return base64URL(Data(bytes))
  }

  /// The PKCE S256 challenge of a verifier (RFC 7636).
  static func challenge(_ verifier: String) -> String {
    base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
  }

  /// A query value with everything but the unreserved characters percent-encoded.
  static func encode(_ value: String) -> String {
    let allowed = CharacterSet(
      charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
    return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
  }

  /// The authorization URL with the OAuth parameters appended to its query.
  static func authorizationURL(
    _ base: String, clientId: String, redirectUri: String, challenge: String, state: String,
    scope: String?
  ) -> URL? {
    guard var components = URLComponents(string: base), components.scheme == "https" else {
      return nil
    }
    var params: [(String, String)] = [
      ("response_type", "code"),
      ("client_id", clientId),
      ("redirect_uri", redirectUri),
      ("code_challenge", challenge),
      ("code_challenge_method", "S256"),
      ("state", state),
    ]
    if let scope = scope { params.append(("scope", scope)) }
    components.percentEncodedQueryItems =
      (components.percentEncodedQueryItems ?? [])
      + params.map { URLQueryItem(name: $0.0, value: encode($0.1)) }
    return components.url
  }

  /// The settlement of a finished web session: the state is checked first, so
  /// a response that is not this request's is never taken for one.
  static func webOutcome(
    callback: URL?, error: Error?, state: String, verifier: String, redirectUri: String
  ) -> (String?, String?) {
    if let error = error as NSError? {
      if error.domain == ASWebAuthenticationSessionError.errorDomain && error.code == webCanceled {
        return (nil, cancelled("signInWithWeb"))
      }
      return (nil, failed("signInWithWeb", code: error.code))
    }
    guard let callback = callback,
      let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems
    else { return (nil, noCode) }
    func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
    guard value("state") == state else { return (nil, stateMismatch) }
    if let failure = value("error") {
      return (nil, webError(String(failure.prefix(maxErrorLength))))
    }
    guard let code = value("code"), !code.isEmpty else { return (nil, noCode) }
    return (
      json(["code": code, "codeVerifier": verifier, "redirectUri": redirectUri, "state": state]),
      nil
    )
  }

  /// The result of an Apple ID credential, or nil without an identity token.
  static func appleResult(_ credential: ASAuthorizationAppleIDCredential) -> String? {
    guard let tokenData = credential.identityToken,
      let idToken = String(data: tokenData, encoding: .utf8)
    else { return nil }
    var out: [String: Any] = ["provider": "apple", "userId": credential.user, "idToken": idToken]
    if let code = credential.authorizationCode.flatMap({ String(data: $0, encoding: .utf8) }) {
      out["authorizationCode"] = code
    }
    if let email = credential.email, !email.isEmpty { out["email"] = email }
    if let fullName = credential.fullName {
      let name = PersonNameComponentsFormatter().string(from: fullName)
      if !name.isEmpty { out["name"] = name }
    }
    return json(out)
  }

  static func stateName(_ state: ASAuthorizationAppleIDProvider.CredentialState) -> String {
    switch state {
    case .authorized: return "authorized"
    case .revoked: return "revoked"
    case .transferred: return "transferred"
    default: return "notFound"
    }
  }

  // MARK: - plugin calls

  /// Sends \`revoked\` when the user stops using Sign in with Apple with this app.
  func attach(_ revoked: @escaping () -> Void) {
    DispatchQueue.main.async {
      self.onRevoked = revoked
      guard self.revokedObserver == nil else { return }
      // The shared instance lives as long as the app, so the observer holds it.
      self.revokedObserver = NotificationCenter.default.addObserver(
        forName: ASAuthorizationAppleIDProvider.credentialRevokedNotification, object: nil,
        queue: .main
      ) { _ in self.onRevoked?() }
    }
  }

  func handle(method: String, argsJson: String, complete: @escaping (String?, String?) -> Void) {
    let args =
      (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
    DispatchQueue.main.async {
      switch method {
      case "getAvailability":
        complete(Self.json(["platform": Self.appleEnabled, "password": false, "web": true]), nil)
      case "signInWithPlatform": self.signInWithApple(args, complete)
      case "getCredentialState": self.credentialState(args, complete)
      case "signInWithPassword":
        // The password provider never answers on the watch, so it is not asked.
        complete(nil, Self.passwordNotAvailable)
      case "signInWithWeb": self.signInWithWeb(args, complete)
      case "signOut":
        // Apple has no sign-out call; the app forgets its own session.
        complete(nil, nil)
      default: complete(nil, "SignIn.\\(method) is not supported")
      }
    }
  }

  /// A development reload replaced the script: the sign-ins it started are
  /// settled as cancelled, and the runtime drops the answers. The web session
  /// closes; an Apple sheet cannot be closed from the app (no cancel on
  /// watchOS), and what it returns later is ignored.
  func reset() {
    DispatchQueue.main.async {
      if let call = self.appleCall {
        self.appleCall = nil
        call.complete(nil, Self.cancelled("signInWithPlatform"))
      }
      let session = self.webSession
      self.webSession = nil
      if let call = self.webCall {
        self.webCall = nil
        call.complete(nil, Self.cancelled("signInWithWeb"))
      }
      session?.cancel()
    }
  }

  // MARK: - Sign in with Apple

  private func signInWithApple(
    _ args: [String: Any], _ complete: @escaping (String?, String?) -> Void
  ) {
    guard Self.appleEnabled else {
      complete(nil, Self.notSetUp("signInWithPlatform"))
      return
    }
    guard appleCall == nil else {
      complete(nil, Self.inProgress("signInWithPlatform"))
      return
    }
    let request = ASAuthorizationAppleIDProvider().createRequest()
    let scopes = args["scopes"] as? [String] ?? []
    request.requestedScopes = scopes.compactMap { scope -> ASAuthorization.Scope? in
      switch scope {
      case "email": return .email
      case "name": return .fullName
      default: return nil
      }
    }
    if let nonce = args["nonce"] as? String, !nonce.isEmpty { request.nonce = nonce }
    let controller = ASAuthorizationController(authorizationRequests: [request])
    controller.delegate = self
    appleCall = (controller, complete)
    controller.performRequests()
  }

  private func finishApple(_ controller: ASAuthorizationController, _ result: String?, _ error: String?) {
    guard let call = appleCall, call.controller === controller else { return }
    appleCall = nil
    call.complete(result, error)
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    let result = (authorization.credential as? ASAuthorizationAppleIDCredential).flatMap(Self.appleResult)
    DispatchQueue.main.async {
      self.finishApple(controller, result, result == nil ? Self.noIdToken : nil)
    }
  }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    let failure = error as NSError
    let message: String
    if failure.domain == ASAuthorizationError.errorDomain && failure.code == Self.authorizationCanceled {
      message = Self.cancelled("signInWithPlatform")
    } else if failure.domain == ASAuthorizationError.errorDomain
      && failure.code == Self.authorizationUnknown
    {
      message = Self.notSetUp("signInWithPlatform")
    } else {
      message = Self.failed("signInWithPlatform", code: failure.code)
    }
    DispatchQueue.main.async { self.finishApple(controller, nil, message) }
  }

  private func credentialState(
    _ args: [String: Any], _ complete: @escaping (String?, String?) -> Void
  ) {
    guard Self.appleEnabled else {
      complete(nil, Self.notSetUp("getCredentialState"))
      return
    }
    guard let userId = args["userId"] as? String, !userId.isEmpty,
      userId.utf16.count <= Self.maxIdLength
    else {
      complete(nil, Self.invalid("getCredentialState"))
      return
    }
    // As in Apple's sample code, the state decides; notFound covers a failed check.
    ASAuthorizationAppleIDProvider().getCredentialState(forUserID: userId) { state, _ in
      let name = Self.stateName(state)
      DispatchQueue.main.async { complete(Self.json(["state": name]), nil) }
    }
  }

  // MARK: - OAuth in a web session

  private func signInWithWeb(
    _ args: [String: Any], _ complete: @escaping (String?, String?) -> Void
  ) {
    guard webCall == nil else {
      complete(nil, Self.inProgress("signInWithWeb"))
      return
    }
    guard let scheme = args["callbackScheme"] as? String, !scheme.isEmpty else {
      complete(nil, Self.needsCallbackScheme)
      return
    }
    guard let base = args["authorizationUrl"] as? String,
      let clientId = args["clientId"] as? String, !clientId.isEmpty
    else {
      complete(nil, Self.invalid("signInWithWeb"))
      return
    }
    guard let verifier = Self.random(Self.verifierBytes), let state = Self.random(Self.stateBytes)
    else {
      complete(nil, Self.noRandom)
      return
    }
    let redirectUri = "\\(scheme):/oauth"
    guard
      let url = Self.authorizationURL(
        base, clientId: clientId, redirectUri: redirectUri, challenge: Self.challenge(verifier),
        state: state, scope: args["scope"] as? String)
    else {
      complete(nil, Self.invalid("signInWithWeb"))
      return
    }
    // The provider's host is held to network.allow like a fetch (WearRuntime.swift).
    if let reason = wearAllowListViolation(url) {
      complete(nil, "SignIn.signInWithWeb: \\(reason)")
      return
    }
    let token = nextToken
    nextToken += 1
    let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) {
      [weak self] callback, error in
      let (result, failure) = Self.webOutcome(
        callback: callback, error: error, state: state, verifier: verifier,
        redirectUri: redirectUri)
      DispatchQueue.main.async { self?.finishWeb(token, result, failure) }
    }
    webCall = Pending(token: token, complete: complete)
    webSession = session
    if !session.start() {
      finishWeb(token, nil, Self.notOpened)
    }
  }

  private func finishWeb(_ token: Int, _ result: String?, _ error: String?) {
    guard let call = webCall, call.token == token else { return }
    webCall = nil
    webSession = nil
    call.complete(result, error)
  }
}
`
