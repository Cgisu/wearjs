import Foundation

/// A failure a plugin handler completes with. The code is `error.code` in
/// JavaScript; the message is for people and may change.
struct WearFailure: Error, Equatable {
  let code: WearErrorCode
  let message: String
  init(_ code: WearErrorCode, _ message: String) {
    self.code = code
    self.message = message
  }
}

/// What a plugin handler completes with.
enum WearResult: Equatable {
  /// The call succeeded. `json` is the result as JSON text, or nil for none.
  case success(json: String?)
  case failure(WearFailure)

  /// Success without a result.
  static var ok: WearResult { .success(json: nil) }
  /// Success with a result, as JSON text.
  static func json(_ text: String) -> WearResult { .success(json: text) }
  /// A failure with its code.
  static func fail(_ code: WearErrorCode, _ message: String) -> WearResult {
    .failure(WearFailure(code, message))
  }
}

typealias WearCompletion = (WearResult) -> Void

/// A plugin method handler: the method name, the arguments as JSON text, and
/// the completion, which is called once, from any thread.
typealias WearPluginHandler =
  (_ method: String, _ argsJson: String, _ complete: @escaping WearCompletion) -> Void

extension WearErrorCode {
  /// The code of a Foundation error: a cancelled, timed-out or unconnected
  /// request, or a cancel by the user. Sources map their framework's own
  /// errors first and fall back to this.
  static func of(_ error: Error) -> WearErrorCode {
    let error = error as NSError
    if error.domain == NSURLErrorDomain {
      switch error.code {
      case NSURLErrorCancelled: return .cancelled
      case NSURLErrorTimedOut: return .timeout
      case NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost, NSURLErrorCannotFindHost,
        NSURLErrorCannotConnectToHost:
        return .unavailable
      default: return .nativeError
      }
    }
    if error.domain == NSCocoaErrorDomain && error.code == NSUserCancelledError { return .cancelled }
    return .nativeError
  }
}

/// An argument of a call into the script. Nothing else can be passed:
/// structured data travels as JSON text that the script parses once.
enum WearArg: Equatable {
  case string(String)
  case number(Double)
  case bool(Bool)
  case undefined
}

/// The arguments of `__wearNativeResponse(callbackId, dataJson, errorCode,
/// errorMessage)` for a result: a success has no code, and no result is
/// undefined; a failure has no data.
func wearResponseArgs(callbackId: String, result: WearResult) -> [WearArg] {
  switch result {
  case let .success(json):
    return [.string(callbackId), json.map(WearArg.string) ?? .undefined]
  case let .failure(failure):
    return [.string(callbackId), .undefined, .string(failure.code.rawValue), .string(failure.message)]
  }
}
