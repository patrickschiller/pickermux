import Foundation

public enum OllamaLivePhase: String, Decodable, Equatable {
  case preparing, thinking, responding
  case toolCall = "tool_call"
}

public struct OllamaLiveRequest: Decodable, Equatable {
  public let phase: OllamaLivePhase
  public let elapsedMs: Int
  public let outputTokenEstimate: Int?
  public let outputTokensPerSecond: Double?
  public let thinking: String?
  public let thinkingTruncated: Bool?
}

public struct OllamaLiveProgress: Decodable, Equatable {
  public let schemaVersion: Int
  public let activeRequests: Int
  public let request: OllamaLiveRequest?

  private struct Envelope: Decodable {
    let schemaVersion: Int
    let ok: Bool
    let code: String
    let data: OllamaLiveProgress
  }

  public static func decode(_ data: Data, showThinking: Bool) throws -> OllamaLiveProgress {
    guard data.count <= 128 * 1024,
          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          Set(object.keys) == Set(["schemaVersion", "ok", "code", "data"]),
          let projection = object["data"] as? [String: Any],
          Set(projection.keys) == Set(["schemaVersion", "activeRequests", "request"]),
          let envelope = try? JSONDecoder().decode(Envelope.self, from: data),
          envelope.schemaVersion == 1, envelope.ok, envelope.code == "OK",
          envelope.data.schemaVersion == 1, (0...128).contains(envelope.data.activeRequests),
          (envelope.data.activeRequests == 0) == (envelope.data.request == nil)
    else { throw CompanionFailure.incompatibleProtocol }

    if let request = envelope.data.request {
      let fields = ["phase", "elapsedMs", "outputTokenEstimate", "outputTokensPerSecond", "thinking", "thinkingTruncated"]
      guard let row = projection["request"] as? [String: Any], Set(row.keys).isSubset(of: Set(fields)),
            (0...3_600_000).contains(request.elapsedMs),
            row["outputTokenEstimate"] == nil || (1...1_000_000).contains(request.outputTokenEstimate ?? 0),
            row["outputTokensPerSecond"] == nil || (request.outputTokenEstimate != nil &&
              request.outputTokensPerSecond.map { $0.isFinite && $0 > 0 && $0 <= 1_000_000 } == true),
            row["thinking"] == nil || (showThinking && request.thinking.map { !$0.isEmpty && $0.utf8.count <= 16_384 } == true),
            row["thinkingTruncated"] == nil || (request.thinking != nil && request.thinkingTruncated != nil)
      else { throw CompanionFailure.incompatibleProtocol }
    }
    return envelope.data
  }
}
