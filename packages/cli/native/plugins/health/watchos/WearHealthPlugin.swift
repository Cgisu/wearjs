import Foundation

/// The Health plugin (@wearjs/plugin-health). The calls go to
/// WearHealthSource (WearHealth.swift), which owns HealthKit. Answers go
/// through `complete`, so the runtime drops one whose script has been
/// replaced; events leave through emitPluginEvent.
enum WearHealthPlugin {
  /// The system relaunches the app to recover a workout session that was
  /// active when the app ended, before any runtime exists.
  static func launch() {
    WearAppEvents.onWorkoutRecovery { WearHealthSource.shared.recoverActiveWorkout() }
  }

  static func register(_ runtime: WearRuntime) {
    let source = WearHealthSource.shared
    source.attach { [weak runtime] event, data in
      runtime?.emitPluginEvent("Health", event, dataJson: WearHealthModel.json(data))
    }
    runtime.registerPlugin("Health") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
    // A workout session outlives the app's process, and the system calls the
    // recovery hook on some of the starts that follow, not on all of them. A
    // start without it would leave the session unknown to the app, which
    // could then neither end that workout nor begin another. So every start
    // asks HealthKit for a session that is still active. Where the hook does
    // come, this request is answered without a session and the hook's finds
    // it; a session that arrives twice is taken once (`recovered`).
    source.recoverActiveWorkout()
  }
}
