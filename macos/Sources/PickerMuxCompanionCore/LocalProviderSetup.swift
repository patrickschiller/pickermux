import Foundation

public enum LocalProviderKind: String, Codable, CaseIterable, Identifiable {
  case lmstudio, ollama

  public var id: Self { self }
  public var title: String { self == .lmstudio ? "LM Studio" : "Ollama" }
  public var defaultPort: Int { self == .lmstudio ? 1234 : 11434 }
  public var endpoint: String { self == .lmstudio ? "/v1/responses" : "/api/chat" }
}

public enum LocalProviderStatus: String, Decodable {
  case nativeOnly = "native-only"
  case lmstudio, ollama, custom, unknown

  public var provider: LocalProviderKind? { LocalProviderKind(rawValue: rawValue) }
}

public struct LocalProviderModel: Codable, Equatable {
  public let id: String
  public let contextWindow: Int

  public init(id: String, contextWindow: Int) {
    self.id = id
    self.contextWindow = contextWindow
  }

  var isValid: Bool {
    let pattern = #"^(?:(?:[A-Za-z0-9_][A-Za-z0-9_.:-]{0,349}/)?[A-Za-z0-9_][A-Za-z0-9_-]{0,79}/)?[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}:[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$"#
    return id.utf8.count <= 600 && id == id.trimmingCharacters(in: .whitespacesAndNewlines) &&
      id.range(of: pattern, options: .regularExpression) != nil &&
      id.range(of: ":(local|cloud)$|-cloud$", options: [.regularExpression, .caseInsensitive]) == nil &&
      (1_024...262_144).contains(contextWindow)
  }
}

public struct LocalProviderProfile: Codable, Equatable {
  public let kind: LocalProviderKind
  public let port: Int
  public let models: [LocalProviderModel]?

  public init(kind: LocalProviderKind, port: Int, models: [LocalProviderModel]? = nil) {
    self.kind = kind
    self.port = port
    self.models = models
  }

  public var isValid: Bool {
    guard (1...65_535).contains(port) else { return false }
    if kind == .lmstudio { return models == nil }
    guard let models, (1...16).contains(models.count) else { return false }
    return Set(models.map(\.id)).count == models.count && models.allSatisfy(\.isValid) &&
      models.reduce(0) { $0 + $1.id.utf8.count } <= 2_500
  }

  var requestFields: [String: Any] {
    var fields: [String: Any] = ["kind": kind.rawValue, "port": port]
    if let models {
      fields["models"] = models.map { ["id": $0.id, "contextWindow": $0.contextWindow] }
    }
    return fields
  }

  func matchesProtocolFields(_ value: Any?) -> Bool {
    guard isValid, let fields = value as? [String: Any],
          Set(fields.keys) == Set(requestFields.keys) else { return false }
    guard kind == .ollama else { return true }
    guard let modelFields = fields["models"] as? [[String: Any]] else { return false }
    return modelFields.allSatisfy { Set($0.keys) == ["id", "contextWindow"] }
  }
}

public struct LocalProviderSettings: Decodable, Equatable {
  public let action: String
  public let status: String
  public let localProviderKind: LocalProviderStatus
  public let localProviderProfiles: [String: LocalProviderProfile]

  public func profile(_ kind: LocalProviderKind) -> LocalProviderProfile? {
    localProviderProfiles[kind.rawValue]
  }

  func matchesProtocolFields(_ fields: [String: Any]) -> Bool {
    guard status == "ready", localProviderKind != .unknown,
          Set(fields.keys) == ["action", "status", "localProviderKind", "localProviderProfiles"],
          let profiles = fields["localProviderProfiles"] as? [String: Any],
          Set(profiles.keys) == Set(localProviderProfiles.keys) else { return false }
    return localProviderProfiles.allSatisfy { key, profile in
      key == profile.kind.rawValue && profile.matchesProtocolFields(profiles[key])
    } && (localProviderKind.provider.map { localProviderProfiles[$0.rawValue] != nil } ?? true)
  }
}

public struct LocalProviderPreview: Decodable {
  public let action: String
  public let status: String
  public let canApply: Bool
  public let requiresConfirmation: Bool
  public let previewToken: String
  public let localProviderKind: LocalProviderKind

  func matchesProtocolFields(_ fields: [String: Any]) -> Bool {
    status == "ready" && canApply && requiresConfirmation && validLocalProviderPreviewToken(previewToken) &&
      Set(fields.keys) == ["action", "status", "canApply", "requiresConfirmation", "previewToken", "localProviderKind"]
  }
}

public struct LocalProviderApplyCompletion: Decodable {
  public let action: String
  public let status: String
  public let updated: Bool
  public let restartRequired: Bool
  public let localProviderKind: LocalProviderKind
  public let certificationIncomplete: Bool?
  public let version: String?

  func matchesProtocolFields(_ fields: [String: Any]) -> Bool {
    let required: Set<String> = ["action", "status", "updated", "restartRequired", "localProviderKind"]
    let keys = Set(fields.keys)
    return status == "applied" && updated && restartRequired && required.isSubset(of: keys) &&
      keys.isSubset(of: required.union(["certificationIncomplete", "version"])) &&
      (version.map(isVersion) ?? (fields["version"] == nil)) &&
      (certificationIncomplete != nil || fields["certificationIncomplete"] == nil)
  }
}

func validLocalProviderPreviewToken(_ value: String) -> Bool {
  value.utf8.count == 64 && value.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil
}
