import Foundation
import Security

/// The SecureStorage plugin (@wearjs/plugin-secure-storage): Keychain
/// Services generic-password items, one per key, in the app's own access
/// group: no keychain-sharing entitlement is involved
/// (developer.apple.com/documentation/security/sharing-access-to-keychain-items-among-a-collection-of-apps).
enum WearSecureStoragePlugin {
  static func register(_ runtime: WearRuntime) {
    let service = (Bundle.main.bundleIdentifier ?? "wear") + ".wear.secure-storage"
    // The value is stored as a format byte followed by UTF-8, so an empty
    // string is still a non-empty item.
    let formatByte: UInt8 = 1
    let queue = DispatchQueue(label: "wear-secure-storage")

    // A Keychain status with the system's description of it, when there is one.
    func statusText(_ status: OSStatus) -> String {
      guard let detail = SecCopyErrorMessageString(status, nil) as String? else { return "\(status)" }
      return "\(status) (\(detail))"
    }

    func keychainFailure(_ operation: String, _ status: OSStatus) -> WearResult {
      .fail(.nativeError, "SecureStorage.\(operation) failed: Keychain status \(statusText(status))")
    }

    // Every query is limited to this service and to items that stay on this device.
    func query(_ account: String?) -> [String: Any] {
      var query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrSynchronizable as String: false,
      ]
      if let account = account { query[kSecAttrAccount as String] = account }
      return query
    }

    func json(_ object: [String: Any]) -> WearResult {
      let data = try? JSONSerialization.data(withJSONObject: object)
      return .json(data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}")
    }

    runtime.registerPlugin("SecureStorage") { method, argsJson, complete in
      let args = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
      let key = (args["key"] as? String).flatMap { $0.isEmpty ? nil : $0 }
      queue.async {
        switch method {
        case "get":
          guard let key = key else {
            complete(.fail(.invalidArgument, "SecureStorage.get needs a key"))
            return
          }
          var lookup = query(key)
          lookup[kSecReturnData as String] = true
          lookup[kSecMatchLimit as String] = kSecMatchLimitOne
          var item: CFTypeRef?
          let status = SecItemCopyMatching(lookup as CFDictionary, &item)
          if status == errSecItemNotFound {
            complete(json(["value": NSNull()]))
          } else if status != errSecSuccess {
            complete(keychainFailure("get", status))
          } else if let data = item as? Data, data.first == formatByte,
            let value = String(data: data.dropFirst(), encoding: .utf8)
          {
            complete(json(["value": value]))
          } else {
            complete(.fail(.nativeError, "SecureStorage.get: the stored value for key \"\(key)\" is not in a known format"))
          }
        case "set":
          guard let key = key, let value = args["value"] as? String else {
            complete(.fail(.invalidArgument, "SecureStorage.set needs key and value"))
            return
          }
          var data = Data([formatByte])
          data.append(Data(value.utf8))
          // Readable by the app after the first unlock and never leaves this
          // device (developer.apple.com/documentation/security/ksecattraccessibleafterfirstunlockthisdeviceonly).
          let accessible = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
          let updated = SecItemUpdate(
            query(key) as CFDictionary,
            [kSecValueData as String: data, kSecAttrAccessible as String: accessible] as CFDictionary)
          if updated == errSecSuccess {
            complete(.ok)
          } else if updated == errSecItemNotFound {
            var attributes = query(key)
            attributes[kSecValueData as String] = data
            attributes[kSecAttrAccessible as String] = accessible
            let added = SecItemAdd(attributes as CFDictionary, nil)
            complete(added == errSecSuccess ? .ok : keychainFailure("set", added))
          } else {
            complete(keychainFailure("set", updated))
          }
        case "remove":
          guard let key = key else {
            complete(.fail(.invalidArgument, "SecureStorage.remove needs a key"))
            return
          }
          let status = SecItemDelete(query(key) as CFDictionary)
          complete(status == errSecSuccess || status == errSecItemNotFound ? .ok : keychainFailure("remove", status))
        case "clear":
          let status = SecItemDelete(query(nil) as CFDictionary)
          complete(status == errSecSuccess || status == errSecItemNotFound ? .ok : keychainFailure("clear", status))
        case "keys":
          var lookup = query(nil)
          lookup[kSecReturnAttributes as String] = true
          lookup[kSecMatchLimit as String] = kSecMatchLimitAll
          var items: CFTypeRef?
          let status = SecItemCopyMatching(lookup as CFDictionary, &items)
          if status == errSecItemNotFound {
            complete(json(["keys": [String]()]))
          } else if status != errSecSuccess {
            complete(keychainFailure("keys", status))
          } else {
            let rows = (items as? [[String: Any]]) ?? []
            complete(json(["keys": rows.compactMap { $0[kSecAttrAccount as String] as? String }.sorted()]))
          }
        default:
          complete(.fail(.notImplemented, "SecureStorage.\(method) is not supported"))
        }
      }
    }
  }
}
