import Foundation
import XCTest
@testable import PickerMuxCompanionCore

final class OllamaLiveProgressTests: XCTestCase {
  private func sample(active: Int = 1, request: Any) throws -> Data {
    try JSONSerialization.data(withJSONObject: [
      "schemaVersion": 1, "ok": true, "code": "OK",
      "data": ["schemaVersion": 1, "activeRequests": active, "request": request]
    ])
  }

  func testActivePhaseAndEstimatesDecodeSeparatelyFromTerminalUsage() throws {
    let status = try OllamaLiveProgress.decode(sample(request: [
      "phase": "tool_call", "elapsedMs": 500, "outputTokenEstimate": 12, "outputTokensPerSecond": 23.5
    ]), showThinking: false)
    XCTAssertEqual(status.activeRequests, 1)
    XCTAssertEqual(status.request?.phase, .toolCall)
    XCTAssertEqual(status.request?.elapsedMs, 500)
    XCTAssertEqual(status.request?.outputTokenEstimate, 12)
    XCTAssertEqual(status.request?.outputTokensPerSecond, 23.5)
    XCTAssertNil(status.request?.thinking)
    XCTAssertNil(try OllamaLiveProgress.decode(sample(active: 0, request: NSNull()), showThinking: true).request)
  }

  func testThinkingRequiresConsentAndInvalidPayloadsFailClosed() throws {
    let thought = ["phase": "thinking", "elapsedMs": 100, "thinking": "A local preview", "thinkingTruncated": true] as [String: Any]
    XCTAssertEqual(try OllamaLiveProgress.decode(sample(request: thought), showThinking: true).request?.thinking, "A local preview")
    XCTAssertThrowsError(try OllamaLiveProgress.decode(sample(request: thought), showThinking: false))
    for invalid in [
      ["phase": "unknown", "elapsedMs": 1],
      ["phase": "responding", "elapsedMs": 1, "outputTokensPerSecond": 12],
      ["phase": "responding", "elapsedMs": 1, "thinking": String(repeating: "é", count: 8193)],
      ["phase": "preparing", "elapsedMs": -1],
      ["phase": "preparing", "elapsedMs": 1, "requestId": "unexpected"],
    ] as [[String: Any]] {
      XCTAssertThrowsError(try OllamaLiveProgress.decode(sample(request: invalid), showThinking: true))
    }
    XCTAssertThrowsError(try OllamaLiveProgress.decode(sample(active: 1, request: NSNull()), showThinking: true))
  }

  func testLiveClientUsesInstalledLauncherAndSendsConsentOnStdin() async throws {
    let output = try sample(active: 0, request: NSNull())
    let executor = LiveProgressExecutor(output: output)
    let client = PickerMuxClient(executor: executor, launcherResolver: { URL(fileURLWithPath: "/verified/launcher") },
      backendResolver: { throw CompanionFailure.unsafeLauncher }, nodeResolver: { URL(fileURLWithPath: "/verified/node") })
    let progress = try await client.ollamaProgress(showThinking: true)
    XCTAssertEqual(progress.activeRequests, 0)
    XCTAssertEqual(executor.arguments, ["/verified/launcher", "companion", "ollama-progress"])
    let input = try XCTUnwrap(executor.input)
    let request = try XCTUnwrap(JSONSerialization.jsonObject(with: input) as? [String: Any])
    XCTAssertEqual(Set(request.keys), Set(["schemaVersion", "showThinking"]))
    XCTAssertEqual(request["schemaVersion"] as? Int, 1)
    XCTAssertEqual(request["showThinking"] as? Bool, true)
  }
}

private final class LiveProgressExecutor: CompanionExecuting {
  let output: Data
  var arguments: [String] = []
  var input: Data?

  init(output: Data) { self.output = output }

  func run(executable: URL, arguments: [String], input: Data?, environment: [String: String], timeout: TimeInterval) async throws -> ProcessOutput {
    XCTAssertEqual(executable.path, "/verified/node")
    XCTAssertEqual(timeout, 4)
    self.arguments = arguments
    self.input = input
    return ProcessOutput(stdout: output, exitCode: 0)
  }
}
