import Foundation

/// The Attestation plugin (@wearjs/plugin-attestation). The calls go to
/// WearAttestation (WearAttestation.swift): App Attest and DeviceCheck. Its
/// results carry key ids, attestations, assertions and tokens and are never
/// printed.
enum WearAttestationPlugin {
  static func register(_ runtime: WearRuntime) {
    let source = WearAttestation.shared
    // Calls the old script waits for are dropped when a reload replaces it.
    runtime.onScriptReset { source.reset() }
    runtime.registerPlugin("Attestation") { method, argsJson, complete in
      source.handle(method: method, argsJson: argsJson, complete: complete)
    }
  }
}
