import Foundation
import XCTest
@testable import PickerMuxCompanionCore

@MainActor
final class IntegrationToggleTests: XCTestCase {
  func snapshot(active: Bool = false, changes: [String: Any] = [:]) throws -> CompanionSnapshot {
    var value: [String: Any] = [
      "schemaVersion": 1, "capabilities": ["integration-toggle-v1"], "version": "0.9.0",
      "state": active ? "ready" : "inactive", "desktop": ["status": "stopped"],
      "installation": ["status": "installed"], "managedConfig": ["status": active ? "installed" : "deactivated"],
      "service": ["status": active ? "running" : "stopped"], "compatibility": ["status": active ? "compatible" : "not-installed"],
      "accountCache": ["status": "ready"], "recovery": ["status": "idle"],
      "integration": ["status": active ? "pickermux" : "none"],
      "actions": active ? ["configuration-preview", "configuration-apply", "integration-deactivate"] : ["configuration-preview", "configuration-apply"],
      "issues": [],
    ]
    value.merge(changes) { _, next in next }
    return try CompanionSnapshot.decode(JSONSerialization.data(withJSONObject: value))
  }

  func testSwitchUsesOwnedConfigurationAndHonorsBusyUnknownAndRecoveryStates() throws {
    XCTAssertTrue(IntegrationToggleState(snapshot: try snapshot(active: true)).isEnabled)
    XCTAssertTrue(IntegrationToggleState(snapshot: try snapshot(active: true)).canChange)
    XCTAssertFalse(IntegrationToggleState(snapshot: try snapshot()).isEnabled)
    XCTAssertTrue(IntegrationToggleState(snapshot: try snapshot()).canChange)
    XCTAssertFalse(IntegrationToggleState(snapshot: nil).canChange)
    XCTAssertFalse(IntegrationToggleState(snapshot: try snapshot(active: true), busy: true).canChange)
    for changes in [
      ["desktop": ["status": "unknown"]], ["installation": ["status": "unknown"]],
      ["managedConfig": ["status": "modified"]], ["integration": ["status": "conflict"]],
      ["recovery": ["status": "pending", "phase": "suspended"]], ["actions": []],
    ] as [[String: Any]] {
      XCTAssertFalse(IntegrationToggleState(snapshot: try snapshot(active: true, changes: changes)).canChange)
    }
  }

  func testRetainedLocalProviderRecoveryUsesConfigAndKeepsTheToggleDisabled() throws {
    let retained = try snapshot(changes: [
      "capabilities": ["integration-toggle-v1", "native-uninstall-v1", "native-only-lmstudio-setup-v1",
                       "local-provider-setup-v1", "token-usage-v1"],
      "tokenUsage": ["schemaVersion": 1, "status": "unavailable", "providers": []],
      "state": "configuration-conflict",
      "installation": ["status": "not-installed"], "managedConfig": ["status": "deactivated-alias-missing"],
      "integration": ["status": "conflict"], "providerConfiguration": ["status": "external"],
      "localProviderKind": "lmstudio",
      "actions": ["configuration-preview", "local-provider-settings", "local-provider-preview", "local-provider-apply"],
    ])
    XCTAssertTrue(retained.hasRetainedLocalProviderRecovery)
    let state = IntegrationToggleState(snapshot: retained)
    XCTAssertFalse(state.canChange)
    XCTAssertFalse(state.canReviewSetup)
    XCTAssertTrue(state.guidance.contains("Choose a provider in Config"))
    XCTAssertFalse(retained.allowingOnly([.configurationPreview]).hasRetainedLocalProviderRecovery)
  }

  func testFreshPreviewAndConfirmationAreRequiredBeforeInstallation() async throws {
    let client = ToggleClient(snapshot: try snapshot(changes: ["installation": ["status": "not-installed"], "managedConfig": ["status": "not-installed"]]))
    var reviews = [IntegrationReview]()
    let result = try await changePickerMuxIntegration(true, client: client) { review in reviews.append(review); return true }
    guard case .completed(let envelope) = result else { return XCTFail("Confirmed setup should complete") }
    XCTAssertTrue(envelope.ok)
    XCTAssertEqual(client.calls.map(\.action), [.configurationPreview, .configurationApply])
    XCTAssertEqual(client.calls.last?.confirmed, true)
    XCTAssertEqual(client.calls.last?.previewToken, String(repeating: "b", count: 64))
    XCTAssertEqual(reviews.count, 1)
    XCTAssertTrue(reviews[0].title.contains("Install"))
    XCTAssertTrue(reviews[0].text.contains("certification"))
    XCTAssertFalse(IntegrationToggleState(snapshot: client.snapshotValue).isEnabled)
  }

  func testCancellingEitherDirectionPerformsNoMutation() async throws {
    let installing = ToggleClient(snapshot: try snapshot())
    let installResult = try await changePickerMuxIntegration(true, client: installing) { _ in false }
    guard case .cancelled = installResult else { return XCTFail("Setup must honor cancellation") }
    XCTAssertEqual(installing.calls.map(\.action), [.configurationPreview])
    let deactivating = ToggleClient(snapshot: try snapshot(active: true))
    let offResult = try await changePickerMuxIntegration(false, client: deactivating) { _ in false }
    guard case .cancelled = offResult else { return XCTFail("Deactivation must honor cancellation") }
    XCTAssertTrue(deactivating.calls.isEmpty)
  }

  func testDeactivationRequiresFreshAllowedStatusAndExplicitConfirmation() async throws {
    let client = ToggleClient(snapshot: try snapshot(active: true))
    var review: IntegrationReview?
    let result = try await changePickerMuxIntegration(false, client: client) { value in review = value; return true }
    guard case .completed = result else { return XCTFail("Deactivation should complete") }
    XCTAssertEqual(client.calls.map(\.action), [.integrationDeactivate])
    XCTAssertEqual(client.calls.first?.confirmed, true)
    XCTAssertNil(client.calls.first?.previewToken)
    XCTAssertTrue(try XCTUnwrap(review).text.contains("native Codex"))
    XCTAssertTrue(try XCTUnwrap(review).text.contains("complete uninstall"))
    XCTAssertTrue(IntegrationToggleState(snapshot: client.snapshotValue).isEnabled)
  }

  func testBlockedOrRefusedPreviewNeverAsksForConfirmationOrApplies() async throws {
    let blocked = ToggleClient(snapshot: try snapshot(changes: ["actions": ["configuration-preview"]]))
    let denied = try await changePickerMuxIntegration(true, client: blocked) { _ in XCTFail("Unavailable setup must not ask for consent"); return true }
    guard case .blocked = denied else { return XCTFail("Unavailable setup must remain blocked") }
    XCTAssertTrue(blocked.calls.isEmpty)
    let refused = ToggleClient(snapshot: try snapshot())
    refused.previewResult = try CompanionResult.decode(Data(#"{"schemaVersion":1,"ok":true,"code":"COMPLETE","data":{"status":"conflict","canApply":false,"requiresConfirmation":false,"changes":[],"previewToken":null}}"#.utf8))
    let result = try await changePickerMuxIntegration(true, client: refused) { _ in XCTFail("A refused preview must not ask for consent"); return true }
    guard case .blocked = result else { return XCTFail("Conflict must remain blocked") }
    XCTAssertEqual(refused.calls.map(\.action), [.configurationPreview])
  }

  func testStalePreviewFailureDoesNotChangeSwitchOrRetry() async throws {
    let client = ToggleClient(snapshot: try snapshot())
    client.mutationResult = try CompanionResult.decode(Data(#"{"schemaVersion":1,"ok":false,"code":"PREVIEW_STALE"}"#.utf8))
    let result = try await changePickerMuxIntegration(true, client: client) { _ in true }
    guard case .completed(let envelope) = result else { return XCTFail("Backend failure must be returned") }
    XCTAssertFalse(envelope.ok)
    XCTAssertEqual(envelope.code, "PREVIEW_STALE")
    XCTAssertEqual(client.calls.map(\.action), [.configurationPreview, .configurationApply])
    XCTAssertFalse(IntegrationToggleState(snapshot: client.snapshotValue).isEnabled)
  }

  func testExplicitToggleAutomaticallyInstallsWithFreshStatusAndExactPreviewToken() async throws {
    let client = ToggleClient(snapshot: try snapshot(changes: ["installation": ["status": "not-installed"], "managedConfig": ["status": "not-installed"]]))
    let outcome = try await changePickerMuxIntegration(true, client: client, consent: .toggleIntent) { _ in
      XCTFail("A deliberate toggle must not request a second confirmation"); return false
    }
    guard case .completed(let result) = outcome else { return XCTFail("Toggle intent should install") }
    XCTAssertTrue(result.ok)
    XCTAssertEqual(client.statusCalls, 1)
    XCTAssertEqual(client.calls.map(\.action), [.configurationPreview, .configurationApply])
    XCTAssertEqual(client.calls.last?.previewToken, String(repeating: "b", count: 64))
    XCTAssertEqual(client.calls.last?.confirmed, true)
    XCTAssertFalse(IntegrationToggleState(snapshot: client.snapshotValue).isEnabled)
  }

  func testPausedConfigurationChangesRequireReviewEvenForAnExplicitToggle() async throws {
    let value = try snapshot(changes: ["managedConfig": ["status": "deactivated-changed"]])
    let state = IntegrationToggleState(snapshot: value)
    XCTAssertFalse(state.isEnabled)
    XCTAssertTrue(state.canChange)
    XCTAssertTrue(state.guidance.contains("review"))

    let client = ToggleClient(snapshot: value)
    client.previewResult = try pausedConfigurationPreview()
    let declined = try await changePickerMuxIntegration(true, client: client, consent: .toggleIntent) { review in
      XCTAssertTrue(review.text.contains("model, model provider, reasoning effort"))
      XCTAssertTrue(review.text.contains("other Codex changes"))
      XCTAssertTrue(review.text.contains("original picker settings"))
      return false
    }
    guard case .cancelled = declined else { return XCTFail("Declining review must leave the integration paused") }
    XCTAssertEqual(client.calls.map(\.action), [.configurationPreview])

    let accepted = try await changePickerMuxIntegration(true, client: client, consent: .toggleIntent) { _ in true }
    guard case .completed(let result) = accepted else { return XCTFail("Reviewed activation should complete") }
    XCTAssertTrue(result.ok)
    XCTAssertEqual(client.calls.map(\.action), [.configurationPreview, .configurationPreview, .configurationApply])
    XCTAssertEqual(client.calls.last?.confirmed, true)
    XCTAssertEqual(client.calls.last?.previewToken, String(repeating: "b", count: 64))
  }

  func testStatusAndPreviewMustAgreeAboutPausedConfigurationChanges() async throws {
    let paused = ToggleClient(snapshot: try snapshot(changes: ["managedConfig": ["status": "deactivated-changed"]]))
    let unchanged = ToggleClient(snapshot: try snapshot())
    unchanged.previewResult = try pausedConfigurationPreview()
    for client in [paused, unchanged] {
      let result = try await changePickerMuxIntegration(true, client: client, consent: .toggleIntent) { _ in
        XCTFail("A changed preview must be rechecked before confirmation")
        return true
      }
      guard case .blocked = result else { XCTFail("Mismatched status and preview must remain blocked"); continue }
      XCTAssertEqual(client.calls.map(\.action), [.configurationPreview])
    }
  }

  func testPausedConfigurationPreviewRequiresNativeStatusAndExplicitConsent() throws {
    XCTAssertNoThrow(try pausedConfigurationPreview())
    XCTAssertThrowsError(try pausedConfigurationPreview(status: "foreign"))
    XCTAssertThrowsError(try pausedConfigurationPreview(requiresConfirmation: false))
    XCTAssertThrowsError(try pausedConfigurationPreview(changes: ["replace-paused-native-model"]))
    XCTAssertThrowsError(try pausedConfigurationPreview(changes: ["review-paused-config-changes", "review-paused-config-changes"]))
  }

  private func pausedConfigurationPreview(status: String = "none", requiresConfirmation: Bool = true,
      changes: [String] = ["review-paused-config-changes", "replace-paused-native-model", "replace-paused-native-provider",
                           "replace-paused-native-reasoning-effort"]) throws -> CompanionResult {
    try CompanionResult.decode(JSONSerialization.data(withJSONObject: [
      "schemaVersion": 1, "ok": true, "code": "COMPLETE",
      "data": ["status": status, "canApply": true, "requiresConfirmation": requiresConfirmation,
               "changes": changes, "previewToken": String(repeating: "b", count: 64)],
    ]))
  }

  func testExplicitOffToggleIsExactConsentAndDoesNotRequestModalReview() async throws {
    let client = ToggleClient(snapshot: try snapshot(active: true))
    let outcome = try await changePickerMuxIntegration(false, client: client, consent: .toggleIntent) { _ in
      XCTFail("A deliberate off toggle must not request another modal"); return false
    }
    guard case .completed = outcome else { return XCTFail("Off intent should deactivate") }
    XCTAssertEqual(client.statusCalls, 1)
    XCTAssertEqual(client.calls.map(\.action), [.integrationDeactivate])
    XCTAssertEqual(client.calls.first?.confirmed, true)
    XCTAssertNil(client.calls.first?.previewToken)
  }

  func testAutomaticActivationHonorsChangedStatusAndPreviewFailure() async throws {
    let running = ToggleClient(snapshot: try snapshot(changes: ["desktop": ["status": "running"]]))
    let denied = try await changePickerMuxIntegration(true, client: running, consent: .toggleIntent)
    guard case .blocked = denied else { return XCTFail("A newly running Codex must block activation") }
    XCTAssertTrue(running.calls.isEmpty)
    let unavailable = ToggleClient(snapshot: try snapshot())
    unavailable.previewResult = try CompanionResult.decode(Data(#"{"schemaVersion":1,"ok":false,"code":"PROVIDER_UNAVAILABLE"}"#.utf8))
    let failed = try await changePickerMuxIntegration(true, client: unavailable, consent: .toggleIntent)
    guard case .completed(let result) = failed else { return XCTFail("Provider failure must be returned") }
    XCTAssertFalse(result.ok)
    XCTAssertEqual(unavailable.calls.map(\.action), [.configurationPreview])
  }

  func testAutomaticStalePreviewIsNotRetriedAndCancellationAfterPreviewCannotMutate() async throws {
    let stale = ToggleClient(snapshot: try snapshot())
    stale.mutationResult = try CompanionResult.decode(Data(#"{"schemaVersion":1,"ok":false,"code":"PREVIEW_STALE"}"#.utf8))
    let outcome = try await changePickerMuxIntegration(true, client: stale, consent: .toggleIntent)
    guard case .completed(let result) = outcome else { return XCTFail("Stale preview failure must be returned") }
    XCTAssertEqual(result.code, "PREVIEW_STALE")
    XCTAssertEqual(stale.calls.map(\.action), [.configurationPreview, .configurationApply])
    let cancelled = ToggleClient(snapshot: try snapshot())
    cancelled.cancelDuringPreview = true
    let task = Task { try await changePickerMuxIntegration(true, client: cancelled, consent: .toggleIntent) }
    do {
      _ = try await task.value
      XCTFail("Cancelled setup must not mutate")
    } catch { XCTAssertTrue(error is CancellationError) }
    XCTAssertEqual(cancelled.calls.map(\.action), [.configurationPreview])
  }

  func testActiveLegacySetupCanBeReviewedWhileOffRemainsBlocked() async throws {
    let original = try snapshot(active: true)
    let bundled = original.allowingOnly([.configurationPreview, .configurationApply], bundledBackend: true)
    let state = IntegrationToggleState(snapshot: bundled)
    XCTAssertTrue(state.isEnabled)
    XCTAssertTrue(state.needsSetupUpgrade)
    XCTAssertTrue(state.canReviewSetup)
    XCTAssertFalse(state.canChange)
    let client = ToggleClient(snapshot: bundled)
    let off = try await changePickerMuxIntegration(false, client: client) { _ in XCTFail("Bundled source cannot deactivate"); return true }
    guard case .blocked = off else { return XCTFail("Legacy off must be blocked") }
    XCTAssertTrue(client.calls.isEmpty)
    let upgrade = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: client) { review in
      XCTAssertTrue(review.title.contains("Update")); return true
    }
    guard case .completed = upgrade else { return XCTFail("Confirmed bundled setup upgrade should complete") }
    XCTAssertEqual(client.calls.map(\.action), [.configurationPreview, .configurationApply])
  }

  func testExplicitInactiveBackendUpgradeIsReviewedAsActivationAndHonorsCancellation() async throws {
    let bundled = try snapshot().allowingOnly([.configurationPreview, .configurationApply], bundledBackend: true)
    let state = IntegrationToggleState(snapshot: bundled)
    XCTAssertFalse(state.isEnabled)
    XCTAssertTrue(state.needsSetupUpgrade)
    XCTAssertTrue(state.canReviewSetup)
    let cancelled = ToggleClient(snapshot: bundled)
    let declined = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: cancelled, consent: .review) { review in
      XCTAssertTrue(review.title.contains("Update"))
      XCTAssertTrue(review.text.contains("also enables"))
      XCTAssertTrue(review.text.contains("provider settings"))
      XCTAssertTrue(review.text.contains("live certification"))
      return false
    }
    guard case .cancelled = declined else { return XCTFail("Backend upgrades must honor reviewed consent") }
    XCTAssertEqual(cancelled.calls.map(\.action), [.configurationPreview])
    let accepted = ToggleClient(snapshot: bundled)
    let completed = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: accepted, consent: .review) { _ in true }
    guard case .completed = completed else { return XCTFail("An authorized inactive upgrade should activate") }
    XCTAssertEqual(accepted.calls.map(\.action), [.configurationPreview, .configurationApply])
  }

  func testBackendUpgradeReviewRequiresClosedCodexReadyCacheAndIdleRecovery() async throws {
    for active in [true, false] {
      for changes in [
        ["desktop": ["status": "running"]], ["desktop": ["status": "unknown"]],
        ["accountCache": ["status": "version-mismatch"]], ["accountCache": ["status": "missing"]],
        ["recovery": ["status": "pending", "phase": "suspended"]], ["recovery": ["status": "unknown"]],
        ["managedConfig": ["status": "modified"]], ["actions": ["configuration-preview"]],
      ] as [[String: Any]] {
        let bundled = try snapshot(active: active, changes: changes)
          .allowingOnly([.configurationPreview, .configurationApply], bundledBackend: true)
        XCTAssertFalse(IntegrationToggleState(snapshot: bundled).canReviewSetup)
        let client = ToggleClient(snapshot: bundled)
        let outcome = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: client) { _ in
          XCTFail("A blocked upgrade cannot request consent"); return true
        }
        guard case .blocked = outcome else { XCTFail("An unsafe upgrade remains blocked"); continue }
        XCTAssertTrue(client.calls.isEmpty)
      }
    }
  }
  private func automaticUpgradeClient(changes: [String: Any] = [:]) throws -> ToggleClient {
    let bundled = try snapshot(active: true, changes: changes)
      .allowingOnly([.configurationPreview, .configurationApply], bundledBackend: true)
    let client = ToggleClient(snapshot: bundled)
    client.previewResult = try CompanionResult.decode(Data("{\"schemaVersion\":1,\"ok\":true,\"code\":\"COMPLETE\",\"data\":{\"status\":\"pickermux\",\"canApply\":true,\"requiresConfirmation\":true,\"changes\":[\"activate-integration\"],\"previewToken\":\"\(String(repeating: "b", count: 64))\"}}".utf8))
    return client
  }

  func testAutomaticUpgradeRequiresOneReviewAndFreshStatusBeforeApply() async throws {
    let client = try automaticUpgradeClient()
    var reviews = 0
    let outcome = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: client,
      consent: .automaticUpgradeReview) { review in
        reviews += 1
        XCTAssertEqual(review.title, "Update installed PickerMux backend?")
        XCTAssertEqual(review.button, "Update backend")
        XCTAssertTrue(review.text.contains("The app is already updated"))
        XCTAssertTrue(review.text.contains("backend version 0.9.0"))
        XCTAssertTrue(review.text.contains("provider settings"))
        XCTAssertTrue(review.text.contains("live certification"))
        XCTAssertFalse(review.text.contains("also enables"))
        XCTAssertEqual(client.statusCalls, 2)
        return true
      }
    guard case .completed(let result) = outcome else { return XCTFail("A confirmed active upgrade should complete") }
    XCTAssertTrue(result.ok)
    XCTAssertEqual(reviews, 1)
    XCTAssertEqual(client.statusCalls, 3)
    XCTAssertEqual(client.calls.map(\.action), [.configurationPreview, .configurationApply])
    XCTAssertEqual(client.calls.last?.confirmed, true)
    XCTAssertEqual(client.calls.last?.previewToken, String(repeating: "b", count: 64))
  }

  func testAutomaticUpgradeCannotAuthorizeActivationDeactivationOrInitialSetup() async throws {
    let inactive = try snapshot().allowingOnly([.configurationPreview, .configurationApply], bundledBackend: true)
    for (enabled, reviewSetup, value) in [
      (true, true, inactive), (false, true, try automaticUpgradeClient().snapshotValue),
      (true, false, try automaticUpgradeClient().snapshotValue), (true, true, try snapshot(active: true)),
    ] {
      let client = ToggleClient(snapshot: value)
      let outcome = try await changePickerMuxIntegration(enabled, reviewInstalledSetup: reviewSetup, client: client,
        consent: .automaticUpgradeReview) { _ in XCTFail("An unsafe automatic offer cannot ask for consent"); return true }
      guard case .blocked = outcome else { XCTFail("Automatic consent is limited to active upgrades"); continue }
      XCTAssertTrue(client.calls.isEmpty)
    }
    for changes in [
      ["state": "configuration-conflict"], ["compatibility": ["status": "update-required"]],
      ["version": "unknown"], ["version": "0.9.0-beta"],
      ["desktop": ["status": "running"]], ["desktop": ["status": "unknown"]],
      ["accountCache": ["status": "missing"]], ["recovery": ["status": "pending", "phase": "suspended"]],
      ["managedConfig": ["status": "modified"]],
    ] as [[String: Any]] {
      let client = try automaticUpgradeClient(changes: changes)
      let outcome = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: client,
        consent: .automaticUpgradeReview) { _ in XCTFail("An unsafe upgrade cannot ask for consent"); return true }
      guard case .blocked = outcome else { XCTFail("An unsafe upgrade must remain blocked"); continue }
      XCTAssertTrue(client.calls.isEmpty)
    }
  }

  func testAutomaticUpgradeRejectsActivationOrReplacementPreviewsWithoutReview() async throws {
    for status in ["none", "ollama", "foreign", "conflict"] {
      let client = try automaticUpgradeClient()
      client.previewResult = try CompanionResult.decode(Data("{\"schemaVersion\":1,\"ok\":true,\"code\":\"COMPLETE\",\"data\":{\"status\":\"\(status)\",\"canApply\":true,\"requiresConfirmation\":true,\"changes\":[\"activate-integration\"],\"previewToken\":\"\(String(repeating: "b", count: 64))\"}}".utf8))
      let outcome = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: client,
        consent: .automaticUpgradeReview) { _ in XCTFail("A changed integration must not be offered as an upgrade"); return true }
      guard case .blocked = outcome else { XCTFail("A foreign or inactive preview must remain blocked"); continue }
      XCTAssertEqual(client.calls.map(\.action), [.configurationPreview])
    }
  }

  func testAutomaticUpgradeBlocksDeactivationOrCodexStartDuringPreviewAndConfirmation() async throws {
    let changedSnapshots = [
      try snapshot().allowingOnly([.configurationPreview, .configurationApply], bundledBackend: true),
      try snapshot(active: true, changes: ["desktop": ["status": "running"]])
        .allowingOnly([.configurationPreview, .configurationApply], bundledBackend: true),
    ]
    for changed in changedSnapshots {
      let duringPreview = try automaticUpgradeClient()
      duringPreview.snapshotAfterPreview = changed
      let previewOutcome = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: duringPreview,
        consent: .automaticUpgradeReview) { _ in XCTFail("Changed preview-time state cannot request consent"); return true }
      guard case .blocked = previewOutcome else { XCTFail("Changed preview-time state must remain blocked"); continue }
      XCTAssertEqual(duringPreview.calls.map(\.action), [.configurationPreview])
      let duringReview = try automaticUpgradeClient()
      let reviewOutcome = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: duringReview,
        consent: .automaticUpgradeReview) { _ in duringReview.snapshotValue = changed; return true }
      guard case .blocked = reviewOutcome else { XCTFail("Changed review-time state must remain blocked"); continue }
      XCTAssertEqual(duringReview.calls.map(\.action), [.configurationPreview])
      XCTAssertEqual(duringReview.statusCalls, 3)
    }
  }

  func testAutomaticUpgradeHonorsDeclinedReviewAndTaskCancellation() async throws {
    let declined = try automaticUpgradeClient()
    let outcome = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: declined,
      consent: .automaticUpgradeReview) { _ in false }
    guard case .cancelled = outcome else { return XCTFail("Automatic upgrade review must honor cancellation") }
    XCTAssertEqual(declined.calls.map(\.action), [.configurationPreview])
    XCTAssertEqual(declined.statusCalls, 2)
    for phase in ["preview", "confirmation"] {
      let client = try automaticUpgradeClient()
      client.cancelDuringPreview = phase == "preview"
      let task = Task {
        try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: client,
          consent: .automaticUpgradeReview) { _ in
            if phase == "preview" { XCTFail("Cancelled preview cannot request consent") }
            withUnsafeCurrentTask { $0?.cancel() }
            return true
          }
      }
      do { _ = try await task.value; XCTFail("Cancelled upgrade cannot apply") }
      catch { XCTAssertTrue(error is CancellationError) }
      XCTAssertEqual(client.calls.map(\.action), [.configurationPreview])
    }
  }

  func testAutomaticUpgradeReturnsFailedPreviewOrApplyWithoutRetry() async throws {
    for (phase, code) in [("preview", "PROVIDER_UNAVAILABLE"), ("apply", "PREVIEW_STALE"), ("apply", "SETUP_FAILED")] {
      let client = try automaticUpgradeClient()
      let failure = try CompanionResult.decode(Data("{\"schemaVersion\":1,\"ok\":false,\"code\":\"\(code)\"}".utf8))
      if phase == "preview" { client.previewResult = failure } else { client.mutationResult = failure }
      var reviews = 0
      let outcome = try await changePickerMuxIntegration(true, reviewInstalledSetup: true, client: client,
        consent: .automaticUpgradeReview) { _ in reviews += 1; return true }
      guard case .completed(let result) = outcome else { XCTFail("The fixed backend failure must be returned"); continue }
      XCTAssertFalse(result.ok)
      XCTAssertEqual(result.code, code)
      XCTAssertEqual(reviews, phase == "preview" ? 0 : 1)
      XCTAssertEqual(client.calls.map(\.action), phase == "preview" ? [.configurationPreview] : [.configurationPreview, .configurationApply])
    }
  }
}

private final class ToggleClient: CompanionControlling {
  struct Call {
    let action: CompanionAction
    let confirmed: Bool
    let previewToken: String?
  }
  var snapshotValue: CompanionSnapshot
  var statusCalls = 0
  var cancelDuringPreview = false
  var snapshotAfterPreview: CompanionSnapshot?
  var calls = [Call]()
  var previewResult: CompanionResult
  var mutationResult: CompanionResult

  init(snapshot: CompanionSnapshot) {
    snapshotValue = snapshot
    previewResult = try! CompanionResult.decode(Data("{\"schemaVersion\":1,\"ok\":true,\"code\":\"COMPLETE\",\"data\":{\"status\":\"none\",\"canApply\":true,\"requiresConfirmation\":true,\"changes\":[\"reactivate-integration\"],\"previewToken\":\"\(String(repeating: "b", count: 64))\"}}".utf8))
    mutationResult = try! CompanionResult.decode(Data(#"{"schemaVersion":1,"ok":true,"code":"COMPLETE"}"#.utf8))
  }
  func status() async throws -> CompanionSnapshot { statusCalls += 1; return snapshotValue }
  func run(_ action: CompanionAction, confirmed: Bool, previewToken: String?) async throws -> CompanionResult {
    calls.append(Call(action: action, confirmed: confirmed, previewToken: previewToken))
    if action == .configurationPreview && cancelDuringPreview {
      withUnsafeCurrentTask { $0?.cancel() }
    }
    if action == .configurationPreview, let snapshotAfterPreview { snapshotValue = snapshotAfterPreview }
    return action == .configurationPreview ? previewResult : mutationResult
  }
}
