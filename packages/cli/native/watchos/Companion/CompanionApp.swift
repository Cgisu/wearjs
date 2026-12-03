import SwiftUI

/// The iPhone app that carries the watch app. It shows what the watch sends
/// and lets you send something back; replace it with your own iPhone app and
/// keep calling WearPhoneLink.shared.activate() at launch (WearPhoneLink.swift
/// is managed by wear.js and stays current with the watch side).
@main
struct CompanionApp: App {
  init() {
    WearPhoneLink.shared.activate()
  }

  var body: some Scene {
    WindowGroup {
      CompanionView()
    }
  }
}

struct CompanionView: View {
  @State private var reachable = false
  @State private var lastMessage = "none"
  @State private var lastContext = "none"
  @State private var status = ""

  private let link = WearPhoneLink.shared

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Watch reachable: \(reachable ? "yes" : "no")")
        .accessibilityIdentifier("phone.reachable")
      Text("Last message: \(lastMessage)")
        .accessibilityIdentifier("phone.lastMessage")
      Text("Last context: \(lastContext)")
        .accessibilityIdentifier("phone.lastContext")
      Button("Send to watch") {
        let message: [String: Any] = ["kind": "ping", "from": "phone", "at": Date().timeIntervalSince1970]
        link.send(message) { error in
          status = error.map { "Send failed: \($0.localizedDescription)" } ?? "Sent"
        }
      }
      .accessibilityIdentifier("phone.send")
      Button("Queue to watch") {
        do {
          try link.transfer(["kind": "queued", "from": "phone", "at": Date().timeIntervalSince1970])
          status = "Queued"
        } catch {
          status = "Queue failed: \(error.localizedDescription)"
        }
      }
      .accessibilityIdentifier("phone.transfer")
      Button("Update context") {
        do {
          try link.updateContext(["phoneTime": Date().timeIntervalSince1970])
          status = "Context updated"
        } catch {
          status = "Update failed: \(error.localizedDescription)"
        }
      }
      .accessibilityIdentifier("phone.context")
      Text(status)
        .font(.footnote)
        .accessibilityIdentifier("phone.status")
    }
    .padding()
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .onAppear {
      reachable = link.isReachable
      if let message = link.latestMessage { lastMessage = Self.describe(message) }
      if let context = link.latestContext { lastContext = Self.describe(context) }
      link.onReachabilityChange = { reachable = $0 }
      link.onMessage = { lastMessage = Self.describe($0) }
      link.onContext = { lastContext = Self.describe($0) }
    }
  }

  private static func describe(_ object: [String: Any]) -> String {
    let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
    return data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
  }
}
