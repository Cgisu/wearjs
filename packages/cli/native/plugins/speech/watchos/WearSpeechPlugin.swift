import Foundation

/// The Speech plugin (@wearjs/plugin-speech). The calls go to WearSpeech
/// (WearSpeech.swift), which owns the speech synthesizer, the tone player
/// and the audio session.
enum WearSpeechPlugin {
  static func register(_ runtime: WearRuntime) {
    let source = WearSpeech.shared
    // A reloaded script starts in silence: what the old one was saying stops.
    runtime.onScriptReset { source.reset() }
    runtime.registerPlugin("Speech") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
}
