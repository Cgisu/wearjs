import CryptoKit
import DeviceCheck
import Foundation

/// The calls of the Attestation plugin (@wearjs/plugin-attestation). All
/// state is touched on the main queue.
///
/// Every call settles once: a call that waits for the attestation service is
/// kept by a number, and the service's answer settles it through that number.
/// A development reload settles the waiting calls and forgets them, so an
/// answer that arrives afterwards finds nothing to settle. Key ids,
/// attestations, assertions and tokens only travel in a call's result;
/// nothing here prints or stores them, and nothing is verified on the watch.
final class WearAttestation: @unchecked Sendable {
  static let shared = WearAttestation()

  static let minChallengeLength = 16
  static let maxChallengeLength = 512
  static let maxClientDataLength = 4096
  static let maxKeyIdLength = 256

  static func notSupported(_ method: String) -> WearResult {
    .fail(.unavailable, "Attestation.\(method) failed: not supported on this watch")
  }
  static func invalidKey(_ method: String) -> WearResult {
    .fail(.nativeError, "Attestation.\(method) failed: the key is not valid, create a new one")
  }
  static func unreachable(_ method: String) -> WearResult {
    .fail(.unavailable, "Attestation.\(method) failed: the attestation service is not reachable, try again")
  }
  static func invalid(_ method: String) -> WearResult {
    .fail(.invalidArgument, "Attestation.\(method) failed: invalid arguments")
  }
  static func cancelled(_ method: String) -> WearResult { .fail(.cancelled, "Attestation.\(method) failed: cancelled") }
  static func failed(_ method: String, code: Int) -> WearResult {
    .fail(.nativeError, "Attestation.\(method) failed: error \(code)")
  }

  private struct Waiting {
    let method: String
    let complete: WearCompletion
  }

  private var waiting: [Int: Waiting] = [:]
  private var nextCall = 0

  static func json(_ object: [String: Any]) -> String {
    (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }

  // MARK: - pure helpers

  /// SHA-256 of the UTF-8 bytes of a string: the client data hash of an
  /// attestation or an assertion. The server hashes the same string.
  static func clientDataHash(_ text: String) -> Data {
    Data(SHA256.hash(data: Data(text.utf8)))
  }

  /// A string argument within its limits, counted in UTF-16 units as the
  /// JavaScript side counts them; nil otherwise.
  static func text(_ args: [String: Any], _ name: String, min: Int, max: Int) -> String? {
    guard let value = args[name] as? String else { return nil }
    let length = value.utf16.count
    return length >= min && length <= max ? value : nil
  }

  /// The failure of a DeviceCheck call: the error's code decides, and its
  /// text is never passed on.
  static func failure(_ method: String, _ error: Error?) -> WearResult {
    guard let failure = error as NSError? else {
      return failed(method, code: DCError.Code.unknownSystemFailure.rawValue)
    }
    guard failure.domain == DCError.errorDomain else { return failed(method, code: failure.code) }
    switch failure.code {
    case DCError.Code.featureUnsupported.rawValue: return notSupported(method)
    case DCError.Code.invalidInput.rawValue: return invalid(method)
    case DCError.Code.invalidKey.rawValue: return invalidKey(method)
    case DCError.Code.serverUnavailable.rawValue: return unreachable(method)
    default: return failed(method, code: failure.code)
    }
  }

  // MARK: - plugin calls

  func handle(method: String, argsJson: String, complete: @escaping WearCompletion) {
    let args =
      (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
    DispatchQueue.main.async {
      switch method {
      case "getAvailability":
        complete(.json(Self.json(["supported": DCAppAttestService.shared.isSupported])))
      case "prepare":
        // App Attest needs no warm-up; the project number is for Wear OS.
        complete(.ok)
      case "createKey": self.createKey(complete)
      case "attestKey": self.attestKey(args, complete)
      case "assert": self.generateAssertion(args, complete)
      case "getDeviceToken": self.deviceToken(complete)
      default: complete(.fail(.notImplemented, "Attestation.\(method) is not supported"))
      }
    }
  }

  /// A development reload replaced the script: the calls it waits for are
  /// settled as cancelled, and the runtime drops the answers. What the
  /// attestation service returns later is ignored.
  func reset() {
    DispatchQueue.main.async {
      let dropped = self.waiting.sorted { $0.key < $1.key }
      self.waiting = [:]
      for (_, call) in dropped { call.complete(Self.cancelled(call.method)) }
    }
  }

  private func wait(_ method: String, _ complete: @escaping WearCompletion) -> Int {
    let call = nextCall
    nextCall += 1
    waiting[call] = Waiting(method: method, complete: complete)
    return call
  }

  /// Settles a waiting call from any queue; a call a reload dropped stays dropped.
  private func finish(_ call: Int, _ result: WearResult) {
    DispatchQueue.main.async {
      guard let entry = self.waiting.removeValue(forKey: call) else { return }
      entry.complete(result)
    }
  }

  // MARK: - App Attest

  private func createKey(_ complete: @escaping WearCompletion) {
    let service = DCAppAttestService.shared
    guard service.isSupported else {
      complete(Self.notSupported("createKey"))
      return
    }
    let call = wait("createKey", complete)
    service.generateKey { keyId, error in
      if let keyId = keyId, !keyId.isEmpty {
        self.finish(call, .json(Self.json(["keyId": keyId])))
      } else {
        self.finish(call, Self.failure("createKey", error))
      }
    }
  }

  private func attestKey(_ args: [String: Any], _ complete: @escaping WearCompletion) {
    let service = DCAppAttestService.shared
    guard service.isSupported else {
      complete(Self.notSupported("attestKey"))
      return
    }
    guard let keyId = Self.text(args, "keyId", min: 1, max: Self.maxKeyIdLength),
      let challenge = Self.text(
        args, "challenge", min: Self.minChallengeLength, max: Self.maxChallengeLength)
    else {
      complete(Self.invalid("attestKey"))
      return
    }
    let call = wait("attestKey", complete)
    service.attestKey(keyId, clientDataHash: Self.clientDataHash(challenge)) { attestation, error in
      if let attestation = attestation {
        self.finish(call, .json(Self.json(["attestation": attestation.base64EncodedString()])))
      } else {
        self.finish(call, Self.failure("attestKey", error))
      }
    }
  }

  private func generateAssertion(
    _ args: [String: Any], _ complete: @escaping WearCompletion
  ) {
    let service = DCAppAttestService.shared
    guard service.isSupported else {
      complete(Self.notSupported("assert"))
      return
    }
    guard let keyId = Self.text(args, "keyId", min: 1, max: Self.maxKeyIdLength),
      let clientData = Self.text(args, "clientData", min: 1, max: Self.maxClientDataLength)
    else {
      complete(Self.invalid("assert"))
      return
    }
    let call = wait("assert", complete)
    service.generateAssertion(keyId, clientDataHash: Self.clientDataHash(clientData)) {
      assertion, error in
      if let assertion = assertion {
        self.finish(
          call, .json(Self.json(["platform": "apple", "token": assertion.base64EncodedString()])))
      } else {
        self.finish(call, Self.failure("assert", error))
      }
    }
  }

  // MARK: - DeviceCheck

  private func deviceToken(_ complete: @escaping WearCompletion) {
    let device = DCDevice.current
    guard device.isSupported else {
      complete(Self.notSupported("getDeviceToken"))
      return
    }
    let call = wait("getDeviceToken", complete)
    device.generateToken { token, error in
      if let token = token {
        self.finish(call, .json(Self.json(["token": token.base64EncodedString()])))
      } else {
        self.finish(call, Self.failure("getDeviceToken", error))
      }
    }
  }
}
