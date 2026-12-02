/**
 * Swift source of the Speech plugin on watchOS, generated into the shell only
 * when `capabilities.speech` is on: AVSpeechSynthesizer for speech and sine
 * tones synthesized into a PCM buffer and played through AVAudioEngine for
 * cues. Both use the app's audio session, set up in one function: category
 * playback, mode voicePrompt, ducking other audio.
 */

export const wearSpeechSwift = `import AVFoundation
import Foundation

/// The calls of the Speech plugin (@wearjs/plugin-speech). All state is
/// touched on the main queue.
///
/// Every call settles once. A speech is keyed by its utterance: a new speech
/// or stop settles the earlier one at once as not completed, and the
/// synthesizer's late didCancel or didFinish for it finds nothing to settle.
/// A cue is keyed by a token in the same way, because stopping a player node
/// also runs its completion handler.
///
/// The synthesizer's delegate protocol is Sendable; the class meets it by
/// touching its state on the main queue only.
final class WearSpeech: NSObject, AVSpeechSynthesizerDelegate, @unchecked Sendable {
  static let shared = WearSpeech()

  static let maxTextLength = 500
  static let maxTones = 16
  static let minToneMs = 20
  static let maxToneMs = 2000
  static let minToneHz = 100.0
  static let maxToneHz = 4000.0
  static let sampleRate = 44100.0
  static let fadeSeconds = 0.005
  static let amplitude = 0.6
  /// How long the session stays active after the last sound, so a sound that
  /// follows at once (a cue and then a speech) does not let other audio come
  /// back up in between.
  static let idleRelease: DispatchTimeInterval = .milliseconds(500)

  static let noEngine = "Speech.speak failed: this watch has no text-to-speech engine"
  static let noOutput = "Speech.speak failed: no audio output"
  static let cueNoOutput = "Speech.playCue failed: no audio output"
  static let badText = "Speech.speak text must be from 1 to 500 characters"
  static let badTones =
    "Speech.playTones takes 1 to 16 tones, each of 20 to 2000 ms at 0 or 100 to 4000 Hz"
  static func noVoice(_ language: String) -> String { "Speech.speak failed: no voice for \\(language)" }

  private struct Speaking {
    /// Held so the utterance, and with it its identity, outlives the call.
    let utterance: AVSpeechUtterance
    let complete: (String?, String?) -> Void
  }

  private struct Cue {
    let token: Int
    let engine: AVAudioEngine
    let player: AVAudioPlayerNode
    let complete: (String?, String?) -> Void
  }

  private let synth = AVSpeechSynthesizer()
  private var speaking: [ObjectIdentifier: Speaking] = [:]
  private var cue: Cue?
  private var nextToken = 0
  private var sessionActive = false
  private var release: DispatchWorkItem?

  private override init() {
    super.init()
    synth.delegate = self
    synth.usesApplicationAudioSession = true
  }

  static func json(_ object: [String: Any]) -> String {
    (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]))
      .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }

  static func result(completed: Bool) -> String { json(["completed": completed]) }

  /// The default rate times \`rate\`, kept within what the synthesizer accepts.
  static func utteranceRate(_ rate: Float) -> Float {
    min(
      AVSpeechUtteranceMaximumSpeechRate,
      max(AVSpeechUtteranceMinimumSpeechRate, AVSpeechUtteranceDefaultSpeechRate * rate))
  }

  /// The tones of a playTones call, or nil when they break the limits.
  static func tones(_ args: [String: Any]) -> [(hz: Double, ms: Int)]? {
    guard let list = args["tones"] as? [Any], !list.isEmpty, list.count <= maxTones else {
      return nil
    }
    var tones: [(hz: Double, ms: Int)] = []
    for item in list {
      guard let tone = item as? [String: Any],
        let hz = (tone["hz"] as? NSNumber)?.doubleValue,
        let msValue = (tone["ms"] as? NSNumber)?.doubleValue,
        hz.isFinite, msValue.isFinite
      else { return nil }
      let ms = Int(msValue.rounded())
      guard ms >= minToneMs, ms <= maxToneMs, hz == 0 || (hz >= minToneHz && hz <= maxToneHz)
      else { return nil }
      tones.append((hz, ms))
    }
    return tones
  }

  /// One mono buffer with every tone in turn; each tone fades in and out over
  /// a few milliseconds so it starts and ends without a click, and a rest is
  /// silence.
  static func buffer(_ tones: [(hz: Double, ms: Int)]) -> AVAudioPCMBuffer? {
    guard let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1)
    else { return nil }
    let counts = tones.map { Int(sampleRate * Double($0.ms) / 1000) }
    let total = counts.reduce(0, +)
    guard total > 0,
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(total)),
      let data = buffer.floatChannelData?[0]
    else { return nil }
    buffer.frameLength = AVAudioFrameCount(total)
    let fade = max(1, Int(sampleRate * fadeSeconds))
    var offset = 0
    for (tone, count) in zip(tones, counts) {
      for i in 0..<count {
        if tone.hz == 0 {
          data[offset + i] = 0
        } else {
          let edge = min(1.0, Double(min(i, count - 1 - i)) / Double(fade))
          data[offset + i] = Float(
            sin(2 * Double.pi * tone.hz * Double(i) / sampleRate) * amplitude * edge)
        }
      }
      offset += count
    }
    return buffer
  }

  // MARK: - plugin calls

  func handle(method: String, argsJson: String, complete: @escaping (String?, String?) -> Void) {
    let args =
      (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
    DispatchQueue.main.async {
      switch method {
      case "getAvailability":
        complete(
          Self.json(["speech": !AVSpeechSynthesisVoice.speechVoices().isEmpty, "sound": true]), nil)
      case "speak": self.speak(args, complete)
      case "stop":
        self.stopAll()
        complete(nil, nil)
      case "playTones": self.playTones(args, complete)
      default: complete(nil, "Speech.\\(method) is not supported")
      }
    }
  }

  /// A development reload replaced the script: what the old one started stops.
  /// Its calls are settled; the runtime drops the answers, as the script is gone.
  func reset() {
    DispatchQueue.main.async { self.stopAll() }
  }

  private func stopAll() {
    interruptSpeech()
    stopCue()
    releaseWhenIdle()
  }

  // MARK: - audio session

  /// The one place the audio session is set up, for speech and cues alike.
  private func activate() throws {
    release?.cancel()
    release = nil
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers])
    try session.setActive(true)
    sessionActive = true
  }

  private var idle: Bool { speaking.isEmpty && cue == nil }

  /// Deactivates the session a moment after the last sound, unless another
  /// sound starts first, so other audio comes back up only when all is quiet.
  private func releaseWhenIdle() {
    guard sessionActive, idle else { return }
    release?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.deactivateIfIdle() }
    release = work
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.idleRelease, execute: work)
  }

  private func deactivateIfIdle() {
    release = nil
    guard sessionActive, idle else { return }
    sessionActive = false
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  // MARK: - speech

  private func speak(_ args: [String: Any], _ complete: @escaping (String?, String?) -> Void) {
    guard let text = args["text"] as? String, !text.isEmpty,
      text.utf16.count <= Self.maxTextLength
    else {
      complete(nil, Self.badText)
      return
    }
    if AVSpeechSynthesisVoice.speechVoices().isEmpty {
      complete(nil, Self.noEngine)
      return
    }
    let voice: AVSpeechSynthesisVoice?
    if let language = args["language"] as? String {
      guard let found = AVSpeechSynthesisVoice(language: language) else {
        complete(nil, Self.noVoice(language))
        return
      }
      voice = found
    } else {
      voice = AVSpeechSynthesisVoice(language: AVSpeechSynthesisVoice.currentLanguageCode())
    }
    let rate = (args["rate"] as? NSNumber)?.floatValue ?? 1
    let utterance = AVSpeechUtterance(string: text)
    utterance.voice = voice
    utterance.rate = Self.utteranceRate(rate.isFinite ? rate : 1)
    // The speech it replaces settles now; the session stays active between them.
    interruptSpeech()
    do {
      try activate()
    } catch {
      complete(nil, Self.noOutput)
      releaseWhenIdle()
      return
    }
    speaking[ObjectIdentifier(utterance)] = Speaking(utterance: utterance, complete: complete)
    synth.speak(utterance)
  }

  private func interruptSpeech() {
    let calls = Array(speaking.values)
    speaking.removeAll()
    synth.stopSpeaking(at: .immediate)
    for call in calls { call.complete(Self.result(completed: false), nil) }
  }

  private func settle(_ utterance: AVSpeechUtterance, completed: Bool) {
    guard let call = speaking.removeValue(forKey: ObjectIdentifier(utterance)) else { return }
    call.complete(Self.result(completed: completed), nil)
    releaseWhenIdle()
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    DispatchQueue.main.async { self.settle(utterance, completed: true) }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    DispatchQueue.main.async { self.settle(utterance, completed: false) }
  }

  // MARK: - cues

  private func playTones(_ args: [String: Any], _ complete: @escaping (String?, String?) -> Void) {
    guard let tones = Self.tones(args), let buffer = Self.buffer(tones) else {
      complete(nil, Self.badTones)
      return
    }
    // A new cue replaces the one playing, which settles now.
    stopCue()
    do {
      try activate()
    } catch {
      complete(nil, Self.cueNoOutput)
      releaseWhenIdle()
      return
    }
    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: buffer.format)
    do {
      try engine.start()
    } catch {
      complete(nil, Self.cueNoOutput)
      releaseWhenIdle()
      return
    }
    let token = nextToken
    nextToken += 1
    cue = Cue(token: token, engine: engine, player: player, complete: complete)
    player.scheduleBuffer(buffer, at: nil, options: [], completionCallbackType: .dataPlayedBack) {
      [weak self] _ in
      DispatchQueue.main.async { self?.finishCue(token) }
    }
    player.play()
  }

  private func finishCue(_ token: Int) {
    guard let current = cue, current.token == token else { return }
    cue = nil
    current.player.stop()
    current.engine.stop()
    current.complete(nil, nil)
    releaseWhenIdle()
  }

  private func stopCue() {
    guard let current = cue else { return }
    cue = nil
    current.player.stop()
    current.engine.stop()
    current.complete(nil, nil)
  }
}
`
