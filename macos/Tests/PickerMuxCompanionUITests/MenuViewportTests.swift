import AppKit
import Combine
import SwiftUI
import XCTest
@testable import PickerMuxCompanionCore
@testable import PickerMuxCompanion

@MainActor
final class MenuViewportTests: XCTestCase {
  func testShortMenuResistsCollapsedWindowProposals() throws {
    let measurements = Measurements()
    let host = NSHostingView(rootView: ViewportProbe(measurements: measurements) {
      CompanionMenuViewport {
        ContentProbe(measurements: measurements) {
          VStack(alignment: .leading, spacing: 12) {
            Text("Use PickerMux in Codex")
            Text("Checking PickerMux…")
          }
          .padding(16)
        }
      }
    })
    assertViewport(host, measurements: measurements)
    let contentSize = try XCTUnwrap(measurements.contentSize)
    XCTAssertGreaterThan(contentSize.height, 0)
    XCTAssertLessThan(contentSize.height, 600)
    XCTAssertEqual(host.fittingSize.height, contentSize.height, accuracy: 0.5)
    XCTAssertLessThan(host.fittingSize.height, 200)
  }

  func testTallMenuKeepsABoundedVerticalViewport() throws {
    let measurements = Measurements()
    let host = NSHostingView(rootView: ViewportProbe(measurements: measurements) {
      CompanionMenuViewport {
        ContentProbe(measurements: measurements) {
          VStack(alignment: .leading, spacing: 12) {
            Text("Token usage")
            ForEach(0..<80) { index in
              Text("Synthetic provider \(index) · Input 120 · Output 30 · Total 150")
                .frame(height: 30)
            }
          }
          .padding(16)
        }
      }
    })
    assertViewport(host, measurements: measurements)
    XCTAssertEqual(host.fittingSize.height, 520, accuracy: 0.5)
    let contentSize = try XCTUnwrap(measurements.contentSize)
    XCTAssertGreaterThan(contentSize.height, host.frame.height)
    XCTAssertLessThanOrEqual(contentSize.width, host.frame.width)
  }

  func testPinnedFooterKeepsItsHeightWhenMenuContentScrolls() throws {
    let footerMeasurements = Measurements()
    let host = NSHostingView(rootView: CompanionMenuViewport {
      VStack {
        ForEach(0..<80) { index in Text("Synthetic row \(index)").frame(height: 30) }
      }
    } footer: {
      ContentProbe(measurements: footerMeasurements) {
        HStack { Text("Config…"); Text("Help…"); Spacer(); Text("Quit") }
          .padding(16)
      }
    })
    settle(host)
    XCTAssertEqual(host.fittingSize.width, 320, accuracy: 0.5)
    let footer = try XCTUnwrap(footerMeasurements.contentSize)
    XCTAssertGreaterThan(footer.height, 30)
    XCTAssertLessThan(footer.height, 80)
    XCTAssertEqual(footer.width, 320, accuracy: 0.5)
    XCTAssertEqual(host.fittingSize.height, 520 + footer.height, accuracy: 0.5)
  }

  func testConfigKeepsItsOwnScrollableViewport() throws {
    let measurements = Measurements()
    let host = NSHostingView(rootView: ViewportProbe(measurements: measurements) {
      CompanionConfigViewport {
        ContentProbe(measurements: measurements) {
          VStack(alignment: .leading, spacing: 12) {
            Text("PickerMux Config")
            ForEach(0..<80) { index in
              Text("Synthetic installation detail \(index)")
                .frame(height: 30)
            }
          }
          .padding(20)
        }
      }
    })
    assertFixedViewport(host, measurements: measurements, width: 500, height: 640)
    let contentSize = try XCTUnwrap(measurements.contentSize)
    XCTAssertGreaterThan(contentSize.height, host.frame.height)
    XCTAssertLessThanOrEqual(contentSize.width, host.frame.width)
  }

  func testTokenCardsFitLongProviderIdsAndLargestCounts() throws {
    let maximum = 9_007_199_254_740_991
    let input = maximum / 2 + 1
    let output = maximum / 2
    let provider: [String: Any] = [
      "providerId": String(repeating: "a", count: 127), "requests": 2, "unavailableRequests": 0,
      "last": ["status": "available", "inputTokens": input, "outputTokens": output, "totalTokens": maximum],
      "totals": ["inputTokens": input, "outputTokens": output, "totalTokens": maximum],
    ]
    let snapshot = try menuSnapshot(providers: [provider])
    let measurements = Measurements()
    let host = NSHostingView(rootView: CompanionMenuViewport {
      ContentProbe(measurements: measurements) { TokenUsageView(snapshot: snapshot).padding(14) }
    })
    settle(host)
    let size = try XCTUnwrap(measurements.contentSize)
    XCTAssertLessThanOrEqual(size.width, 320)
    XCTAssertGreaterThan(size.height, 100)
    XCTAssertLessThan(size.height, 280)
  }

  func testOutputSpeedFitsInACompactTokenCard() throws {
    let performance: [String: Any] = ["schemaVersion": 1, "status": "available", "providers": [[
      "providerId": "lmstudio", "status": "available", "inputTokens": 14900,
      "outputTokens": 320, "totalTokens": 15220, "generationDurationMs": 1500,
    ]]]
    let snapshot = try menuSnapshot(performance: performance)
    let measurements = Measurements()
    let host = NSHostingView(rootView: CompanionMenuViewport {
      ContentProbe(measurements: measurements) { TokenUsageView(snapshot: snapshot).padding(14) }
    })
    settle(host)
    let size = try XCTUnwrap(measurements.contentSize)
    XCTAssertLessThanOrEqual(size.width, 320)
    XCTAssertGreaterThan(size.height, 100)
    XCTAssertLessThan(size.height, 280)
    let provider = try XCTUnwrap(snapshot.tokenUsage?.providers.first)
    let reading = try XCTUnwrap(TokenRateReading(provider: provider, snapshot: snapshot))
    XCTAssertEqual(reading.rate, 320_000.0 / 1500)
    XCTAssertEqual(reading.label, "Output speed")
    XCTAssertTrue(reading.help.contains("excludes prompt processing"))
  }

  func testTokenCardsDistinguishOutputSpeedFromRequestRate() throws {
    let providers: [[String: Any]] = [
      [
        "providerId": "ollama", "requests": 5, "unavailableRequests": 0,
        "last": ["status": "available", "inputTokens": 1144, "outputTokens": 318, "totalTokens": 1462],
        "totals": ["inputTokens": 15328, "outputTokens": 4838, "totalTokens": 20166],
      ],
      [
        "providerId": "lmstudio", "requests": 3, "unavailableRequests": 0,
        "last": ["status": "available", "inputTokens": 2089, "outputTokens": 168, "totalTokens": 2257],
        "totals": ["inputTokens": 7696, "outputTokens": 2297, "totalTokens": 9993],
      ],
    ]
    let performance: [String: Any] = ["schemaVersion": 1, "status": "available", "providers": [
      ["providerId": "ollama", "status": "available", "inputTokens": 1144,
       "outputTokens": 318, "totalTokens": 1462, "generationDurationMs": 7500],
      ["providerId": "lmstudio", "status": "available", "inputTokens": 2089,
       "outputTokens": 168, "totalTokens": 2257, "requestDurationMs": 8500],
    ]]
    let snapshot = try menuSnapshot(providers: providers, performance: performance)
    let usage = try XCTUnwrap(snapshot.tokenUsage)
    let readings = usage.providers.compactMap { TokenRateReading(provider: $0, snapshot: snapshot) }
    XCTAssertEqual(readings.map(\.label), ["Output speed", "Request rate"])
    XCTAssertEqual(readings.map(\.rate), [42.4, 168_000.0 / 8500])
    XCTAssertTrue(readings[1].help.contains("including prompt processing and network transfer"))

    for appearance in [NSAppearance.Name.aqua, .darkAqua] {
      let host = NSHostingView(rootView: TokenUsageView(snapshot: snapshot)
        .frame(width: 292)
        .padding(14)
        .background(Color(nsColor: .windowBackgroundColor))
        .preferredColorScheme(appearance == .aqua ? .light : .dark))
      host.appearance = NSAppearance(named: appearance)
      settle(host)
      XCTAssertEqual(host.fittingSize.width, 320, accuracy: 0.5)
      XCTAssertGreaterThan(host.fittingSize.height, 300)
      XCTAssertLessThan(host.fittingSize.height, 520)
      if let directory = ProcessInfo.processInfo.environment["PICKERMUX_TOKEN_PREVIEW_DIR"] {
        let bitmap = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: bitmap)
        let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
        let filename = appearance == .aqua ? "token-usage-light.png" : "token-usage-dark.png"
        try png.write(to: URL(fileURLWithPath: directory).appendingPathComponent(filename), options: .atomic)
      }
    }
  }

  func testLocalProviderEditorFitsTheConfigWindow() throws {
    let controller = CompanionController(pollingEnabled: false, appVersion: "0.50.0")
    controller.snapshot = try menuSnapshot(
      actions: ["local-provider-preview", "local-provider-apply"],
      providerStatus: .external, version: "0.50.0", localProviderStatus: .ollama, desktopStatus: "stopped")
    let host = NSHostingView(rootView: LocalProviderConfigView(controller: controller)
      .frame(width: 426)
      .padding(16)
      .background(Color(nsColor: .windowBackgroundColor))
      .preferredColorScheme(.light))
    host.appearance = NSAppearance(named: .aqua)
    settle(host)
    XCTAssertEqual(host.fittingSize.width, 458, accuracy: 0.5)
    XCTAssertGreaterThan(host.fittingSize.height, 175)
    XCTAssertLessThan(host.fittingSize.height, 375)
    if let directory = ProcessInfo.processInfo.environment["PICKERMUX_TOKEN_PREVIEW_DIR"] {
      let bitmap = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: bitmap)
      let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
      try png.write(to: URL(fileURLWithPath: directory).appendingPathComponent("local-provider-config.png"), options: .atomic)
    }
  }

  func testOutputSpeedRequiresConcreteProviderRateButKeepsMeasuredZeroVisible() throws {
    func provider(_ providerId: String, input: Int, output: Int) -> [String: Any] {
      [
        "providerId": providerId, "requests": 1, "unavailableRequests": 0,
        "last": ["status": "available", "inputTokens": input, "outputTokens": output,
                 "totalTokens": input + output],
        "totals": ["inputTokens": input, "outputTokens": output, "totalTokens": input + output],
      ]
    }
    let providers = [
      provider("lmstudio", input: 120, output: 0),
      provider("kolibri", input: 200, output: 40),
    ]
    let kolibriOnly: [String: Any] = ["schemaVersion": 1, "status": "available", "providers": [[
      "providerId": "kolibri", "status": "available", "inputTokens": 200,
      "outputTokens": 40, "totalTokens": 240, "generationDurationMs": 1000,
    ]]]
    let unavailable = try menuSnapshot(providers: providers, performance: kolibriOnly)
    let lmStudio = try XCTUnwrap(CompanionPresentation.visibleTokenProviders(
      try XCTUnwrap(unavailable.tokenUsage).providers).first)
    XCTAssertNil(TokenRateReading(provider: lmStudio, snapshot: unavailable))

    let measuredZero: [String: Any] = ["schemaVersion": 1, "status": "available", "providers": [[
      "providerId": "lmstudio", "status": "available", "inputTokens": 120,
      "outputTokens": 0, "totalTokens": 120, "generationDurationMs": 1000,
    ]]]
    let zero = try menuSnapshot(providers: providers, performance: measuredZero)
    let zeroProvider = try XCTUnwrap(CompanionPresentation.visibleTokenProviders(
      try XCTUnwrap(zero.tokenUsage).providers).first)
    XCTAssertEqual(TokenRateReading(provider: zeroProvider, snapshot: zero)?.rate, 0)
    XCTAssertGreaterThan(tokenUsageHeight(zero), tokenUsageHeight(unavailable) + 10)
  }

  func testKolibriUsageAndPerformanceRowsStayHiddenWhileLMStudioRemains() throws {
    func provider(_ providerId: String, input: Int, output: Int) -> [String: Any] {
      [
        "providerId": providerId, "requests": 1, "unavailableRequests": 0,
        "last": ["status": "available", "inputTokens": input, "outputTokens": output, "totalTokens": input + output],
        "totals": ["inputTokens": input, "outputTokens": output, "totalTokens": input + output],
      ]
    }
    let providers = [
      provider("lmstudio", input: 100, output: 20),
      provider("kolibri", input: 200, output: 40),
    ]
    let performance: [String: Any] = ["schemaVersion": 1, "status": "available", "providers": [
      ["providerId": "lmstudio", "status": "available", "inputTokens": 100,
       "outputTokens": 20, "totalTokens": 120, "generationDurationMs": 1000],
      ["providerId": "kolibri", "status": "available", "inputTokens": 200,
       "outputTokens": 40, "totalTokens": 240, "generationDurationMs": 1000],
    ]]
    let snapshot = try menuSnapshot(providers: providers, performance: performance)
    let visible = CompanionPresentation.visibleTokenProviders(try XCTUnwrap(snapshot.tokenUsage).providers)
    XCTAssertEqual(visible.map(\.providerId), ["lmstudio"])
    XCTAssertEqual(snapshot.tokenPerformance?.outputTokensPerSecond(for: try XCTUnwrap(visible.first)), 20)
    XCTAssertTrue(CompanionPresentation.visibleTokenProviders(
      try menuSnapshot(providers: [providers[1]], performance: performance).tokenUsage?.providers ?? []).isEmpty)
  }

  func testDirectMenuUsesVerifiedHeaderAndRendersSyntheticNativePreview() throws {
    let controller = CompanionController(pollingEnabled: false, appVersion: "0.30.0")
    controller.snapshot = try menuSnapshot(version: "0.30.0")
    controller.operationNoticeAction = .configurationApply
    controller.operationFailed = true
    controller.operationNotice = "Synthetic earlier setup failure."
    XCTAssertTrue(controller.lastSetupFailed)
    XCTAssertEqual(controller.integrationLabel, "Enabled in Codex")
    controller.operationNoticeAction = .diagnose
    controller.operationFailed = false
    controller.operationNotice = "Installation checks passed."
    controller.statusCheckNotice = "Status checked just now."
    let host = NSHostingView(rootView: CompanionPanel(controller: controller)
      .background(Color(nsColor: .windowBackgroundColor)).preferredColorScheme(.light))
    host.appearance = NSAppearance(named: .aqua)
    settle(host)
    XCTAssertEqual(host.fittingSize.width, 320, accuracy: 0.5)
    XCTAssertGreaterThan(host.fittingSize.height, 300)
    XCTAssertLessThan(host.fittingSize.height, 600)
    let bitmap = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
    host.cacheDisplay(in: host.bounds, to: bitmap)
    let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
    XCTAssertGreaterThan(png.count, 1000)
    if let path = ProcessInfo.processInfo.environment["PICKERMUX_MENU_PREVIEW_PATH"] {
      try png.write(to: URL(fileURLWithPath: path), options: .atomic)
    }
  }

  func testMenuWithoutMainActionsUsesOnlyTheFooterDividerBoundary() throws {
    let controller = CompanionController(pollingEnabled: false)
    let kolibri: [String: Any] = [
      "providerId": "kolibri", "requests": 1, "unavailableRequests": 0,
      "last": ["status": "available", "inputTokens": 200, "outputTokens": 40, "totalTokens": 240],
      "totals": ["inputTokens": 200, "outputTokens": 40, "totalTokens": 240],
    ]
    controller.snapshot = try menuSnapshot(providers: [kolibri], actions: ["diagnose", "full-refresh", "usage-reset"])
    XCTAssertTrue(CompanionPresentation.mainActions(available: try XCTUnwrap(controller.snapshot).actions).isEmpty)
    XCTAssertEqual(CompanionMenuDividerPlacement.allCases, [.footerBoundary])

    let host = NSHostingView(rootView: CompanionPanel(controller: controller))
    settle(host)
    XCTAssertEqual(host.fittingSize.width, 320, accuracy: 0.5)
    XCTAssertGreaterThan(host.fittingSize.height, 100)
    XCTAssertLessThan(host.fittingSize.height, 520)
  }

  func testAvailableCertificationAndRepairEachAddOneDirectMenuRow() throws {
    func menuHeight(actions: [String]) throws -> CGFloat {
      let controller = CompanionController(pollingEnabled: false)
      controller.snapshot = try menuSnapshot(actions: actions, desktopStatus: "stopped")
      let host = NSHostingView(rootView: CompanionPanel(controller: controller))
      settle(host)
      return host.fittingSize.height
    }

    let heightWithoutActions = try menuHeight(actions: [])
    let rowHeight = try menuHeight(actions: ["refresh"]) - heightWithoutActions
    XCTAssertGreaterThan(rowHeight, 0)
    for action in ["certify", "recover"] {
      XCTAssertEqual(try menuHeight(actions: [action]), heightWithoutActions + rowHeight,
        accuracy: 0.5, action)
    }
    XCTAssertEqual(try menuHeight(actions: ["certify", "recover"]), heightWithoutActions + 2 * rowHeight,
      accuracy: 0.5)
  }

  func testNativeOnlyCompactMenuAddsOneFixedConfigWarningWithoutDuplicatingHeading() throws {
    XCTAssertEqual(CompanionPresentation.menuPrimaryHeadings, [CompanionPresentation.integrationToggleTitle])
    let nativeController = CompanionController(pollingEnabled: false)
    nativeController.snapshot = try menuSnapshot(actions: [], providerStatus: .nativeOnly)
    let externalController = CompanionController(pollingEnabled: false)
    externalController.snapshot = try menuSnapshot(actions: [], providerStatus: .external)
    XCTAssertEqual(CompanionPresentation.compactProviderNotice(for: nativeController.snapshot),
      "No external models configured")
    XCTAssertNil(CompanionPresentation.compactProviderNotice(for: externalController.snapshot))

    let native = NSHostingView(rootView: CompanionPanel(controller: nativeController))
    let external = NSHostingView(rootView: CompanionPanel(controller: externalController))
    settle(native)
    settle(external)
    XCTAssertGreaterThan(native.fittingSize.height, external.fittingSize.height + 20)
    XCTAssertEqual(native.fittingSize.width, 320, accuracy: 0.5)
  }

  func testBundledSetupPromptIsRoutedOutOfTheCompactMenu() throws {
    let controller = CompanionController(pollingEnabled: false)
    let actions = ["configuration-preview", "configuration-apply", "integration-deactivate"]
    let installed = try menuSnapshot(actions: actions)
    controller.snapshot = installed.allowingOnly(
      [.configurationPreview, .configurationApply, .integrationDeactivate], bundledBackend: true)

    XCTAssertTrue(controller.integrationState.isEnabled)
    XCTAssertTrue(controller.integrationState.needsSetupUpgrade)
    XCTAssertNil(CompanionPresentation.compactIntegrationGuidance(for: controller.integrationState))
    XCTAssertFalse(controller.bundledSetupAvailability.isEnabled)
    XCTAssertTrue(try XCTUnwrap(controller.bundledSetupAvailability.disabledReason).contains("Fully quit Codex"))

    let host = NSHostingView(rootView: CompanionPanel(controller: controller))
    settle(host)
    XCTAssertEqual(host.fittingSize.width, 320, accuracy: 0.5)
    XCTAssertGreaterThan(host.fittingSize.height, 100)
    XCTAssertLessThan(host.fittingSize.height, 520)
  }

  func testNestedStateExpansionAndCollapseUpdateDocumentHeightAndKeepFooterOutsideScrolling() throws {
    let state = ExpandingMenuState()
    let host = NSHostingView(rootView: CompanionMenuViewport {
      ExpandingMenuContent(state: state)
    } footer: {
      Text("Synthetic footer").frame(height: 28)
    })
    settle(host)
    let initialHeight = host.fittingSize.height
    let scroll = try XCTUnwrap(findScrollView(host))
    XCTAssertLessThan(initialHeight, 100)
    XCTAssertEqual(scroll.contentView.bounds.minY, 0, accuracy: 0.5)
    XCTAssertTrue(try XCTUnwrap(scroll.documentView).isFlipped)
    state.expanded = true
    settle(host)
    XCTAssertEqual(host.fittingSize.height, 548, accuracy: 0.5)
    XCTAssertGreaterThan(try XCTUnwrap(scroll.documentView).frame.height, 1000)
    XCTAssertEqual(scroll.contentView.bounds.minY, 0, accuracy: 0.5)
    scroll.contentView.scroll(to: NSPoint(x: 0, y: 200))
    scroll.reflectScrolledClipView(scroll.contentView)
    XCTAssertGreaterThan(scroll.contentView.bounds.minY, 100)
    state.expanded = false
    settle(host)
    XCTAssertEqual(host.fittingSize.height, initialHeight, accuracy: 0.5)
    XCTAssertEqual(scroll.contentView.bounds.minY, 0, accuracy: 0.5)
  }

  func testMultipleProvidersAndLongFeedbackRemainBoundedAndScrollable() throws {
    let controller = CompanionController(pollingEnabled: false)
    let providers: [[String: Any]] = (0..<4).map { index in
      ["providerId": "synthetic-provider-\(index)", "requests": 1, "unavailableRequests": 1,
       "last": ["status": "unavailable"], "totals": ["inputTokens": 0, "outputTokens": 0, "totalTokens": 0]]
    }
    controller.snapshot = try menuSnapshot(providers: providers)
    controller.operationNoticeAction = .configurationApply
    controller.operationFailed = true
    controller.operationNotice = String(repeating: "Synthetic setup feedback. ", count: 8)
    let host = NSHostingView(rootView: CompanionPanel(controller: controller))
    settle(host)
    XCTAssertEqual(host.fittingSize.width, 320, accuracy: 0.5)
    XCTAssertLessThanOrEqual(host.fittingSize.height, 620)
    let scroll = try XCTUnwrap(findScrollView(host))
    XCTAssertGreaterThan(try XCTUnwrap(scroll.documentView).frame.height, scroll.frame.height)
    XCTAssertEqual(scroll.contentView.bounds.minY, 0, accuracy: 0.5)
    XCTAssertGreaterThan(host.frame.height - scroll.frame.height, 60)
  }

  func testBackendVersionGuidanceKeepsMenuBoundedAndFooterVisible() throws {
    let controller = CompanionController(pollingEnabled: false, appVersion: "0.22.1")
    controller.snapshot = try menuSnapshot()
    XCTAssertTrue(controller.backendUpgradeAvailable)
    let host = NSHostingView(rootView: CompanionPanel(controller: controller)
      .background(Color(nsColor: .windowBackgroundColor)).preferredColorScheme(.light))
    host.appearance = NSAppearance(named: .aqua)
    settle(host)
    XCTAssertEqual(host.fittingSize.width, 320, accuracy: 0.5)
    XCTAssertLessThanOrEqual(host.fittingSize.height, 620)
    let scroll = try XCTUnwrap(findScrollView(host))
    XCTAssertGreaterThan(host.frame.height - scroll.frame.height, 60)
    if let path = ProcessInfo.processInfo.environment["PICKERMUX_BACKEND_UPDATE_PREVIEW_PATH"] {
      let bitmap = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
      host.cacheDisplay(in: host.bounds, to: bitmap)
      let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
      try png.write(to: URL(fileURLWithPath: path), options: .atomic)
    }
  }

  func testOllamaThinkingDoesNotMoveTheUsageCards() throws {
    func menuHeight(_ progress: OllamaLiveProgress?, showsThinking: Bool = false) throws -> CGFloat {
      let snapshot = try menuSnapshot()
      let host = NSHostingView(rootView: CompanionMenuViewport {
        VStack(spacing: 10) {
          OllamaActivityView(progress: progress, showsThinking: .constant(showsThinking))
          TokenUsageView(snapshot: snapshot)
        }
        .padding(14)
      })
      settle(host)
      return host.fittingSize.height
    }

    let idle = try OllamaLiveProgress.decode(ollamaProgressSample(), showThinking: false)
    let preparing = try OllamaLiveProgress.decode(ollamaProgressSample(activeRequests: 1, request: [
      "phase": "preparing", "elapsedMs": 100,
    ]), showThinking: false)
    let streaming = try OllamaLiveProgress.decode(ollamaProgressSample(activeRequests: 2, request: [
      "phase": "thinking", "elapsedMs": 1000, "outputTokenEstimate": 689, "outputTokensPerSecond": 87.4,
      "thinking": String(repeating: "Synthetic thinking\n", count: 120), "thinkingTruncated": true,
    ]), showThinking: true)
    let height = try menuHeight(idle)
    XCTAssertEqual(try menuHeight(nil), height, accuracy: 0.5)
    XCTAssertEqual(try menuHeight(preparing), height, accuracy: 0.5)
    XCTAssertEqual(try menuHeight(streaming, showsThinking: true), height, accuracy: 0.5)
  }

  func testOllamaThinkingWindowKeepsPollingWhenTheMenuCloses() async throws {
    let sampled = expectation(description: "Open menu samples live progress")
    let thinkingStarted = expectation(description: "Explicit selection requests thinking")
    let displayed = expectation(description: "Thinking arrives while the menu is closed")
    let completed = expectation(description: "A background poll sees the request complete")
    let revoked = expectation(description: "Closing the window revokes the thinking lease")
    let executor = OllamaMenuExecutor(thinkingStarted: thinkingStarted, revoked: revoked, completesRequest: true)
    let client = PickerMuxClient(executor: executor,
      launcherResolver: { URL(fileURLWithPath: "/verified/installed/bin/pickermux.mjs") },
      nodeResolver: { URL(fileURLWithPath: "/verified/node") })
    _ = NSApplication.shared
    var windows: [NSWindow] = []
    let controller = CompanionController(pollingEnabled: false, client: client,
      presentThinkingWindow: { windows.append($0) })
    controller.snapshot = try menuSnapshot(providerStatus: .external, version: "0.52.0", localProviderStatus: .ollama)
    let initialRequests = await executor.requests
    XCTAssertEqual(initialRequests, [])
    XCTAssertTrue(controller.displaysOllamaActivity)
    let observer = controller.$ollamaLiveProgress.compactMap { $0 }.prefix(1).sink { _ in sampled.fulfill() }
    let thinkingObserver = controller.$ollamaLiveProgress.compactMap { $0?.request?.thinking }
      .prefix(1).sink { _ in displayed.fulfill() }
    let completionObserver = controller.$ollamaLiveProgress.compactMap { $0 }
      .filter { $0.activeRequests == 0 }.prefix(1).sink { _ in completed.fulfill() }
    defer {
      observer.cancel()
      thinkingObserver.cancel()
      completionObserver.cancel()
    }

    controller.setMenuVisible(true)
    await fulfillment(of: [sampled], timeout: 2)
    XCTAssertFalse(controller.showsOllamaThinking)
    controller.setOllamaThinkingShown(true)
    let window = try XCTUnwrap(windows.first)
    XCTAssertEqual(window.title, "Ollama Thinking")
    XCTAssertTrue(window.styleMask.contains(.resizable))
    await fulfillment(of: [thinkingStarted], timeout: 2)

    controller.setMenuVisible(false)
    XCTAssertTrue(controller.showsOllamaThinking)
    await executor.finishThinking()
    await fulfillment(of: [displayed], timeout: 2)
    XCTAssertEqual(controller.ollamaLiveProgress?.request?.thinking, "Synthetic thinking")
    await fulfillment(of: [completed], timeout: 3)
    XCTAssertNil(controller.ollamaLiveProgress?.request)
    XCTAssertTrue(controller.showsOllamaThinking)
    controller.setMenuVisible(true)
    XCTAssertTrue(controller.showsOllamaThinking)
    XCTAssertEqual(windows.count, 1)
    controller.setMenuVisible(false)

    window.close()
    XCTAssertNil(controller.ollamaLiveProgress)
    XCTAssertFalse(controller.showsOllamaThinking)
    XCTAssertTrue(controller.displaysOllamaActivity)
    await fulfillment(of: [revoked], timeout: 2)
    let requests = await executor.requests
    XCTAssertEqual(requests, [false, true, true, false])
  }

  func testSwitchingThinkingOffClearsTheWindowAndIgnoresAnOutstandingSample() async throws {
    let sampled = expectation(description: "Open menu samples live progress")
    let thinkingStarted = expectation(description: "Explicit selection requests thinking")
    let revoked = expectation(description: "Turning off thinking revokes its outstanding lease")
    let executor = OllamaMenuExecutor(thinkingStarted: thinkingStarted, revoked: revoked)
    let client = PickerMuxClient(executor: executor,
      launcherResolver: { URL(fileURLWithPath: "/verified/installed/bin/pickermux.mjs") },
      nodeResolver: { URL(fileURLWithPath: "/verified/node") })
    _ = NSApplication.shared
    var thinkingWindow: NSWindow?
    let controller = CompanionController(pollingEnabled: false, client: client,
      presentThinkingWindow: { thinkingWindow = $0 })
    controller.snapshot = try menuSnapshot(providerStatus: .external, version: "0.52.0", localProviderStatus: .ollama)
    let observer = controller.$ollamaLiveProgress.compactMap { $0 }.prefix(1).sink { _ in sampled.fulfill() }
    defer { observer.cancel() }

    controller.setMenuVisible(true)
    await fulfillment(of: [sampled], timeout: 2)
    controller.setOllamaThinkingShown(true)
    await fulfillment(of: [thinkingStarted], timeout: 2)
    let window = try XCTUnwrap(thinkingWindow)
    let closed = expectation(forNotification: NSWindow.willCloseNotification, object: window)
    controller.setOllamaThinkingShown(false)
    XCTAssertFalse(controller.showsOllamaThinking)
    XCTAssertNil(controller.ollamaLiveProgress?.request?.thinking)
    let beforeRevocation = await executor.requests
    XCTAssertEqual(beforeRevocation, [false, true])
    await executor.finishThinking()
    await fulfillment(of: [closed, revoked], timeout: 2)
    XCTAssertNil(controller.ollamaLiveProgress?.request?.thinking)
    controller.setMenuVisible(false)
  }

  private func menuSnapshot(providers: [[String: Any]]? = nil, performance: [String: Any]? = nil,
                            actions: [String]? = nil,
                            providerStatus: ProviderConfigurationKind? = nil,
                            version: String = "0.22.0", localProviderStatus: LocalProviderStatus? = nil,
                            desktopStatus: String = "running") throws -> CompanionSnapshot {
    let syntheticProvider: [String: Any] = [
      "providerId": "lmstudio", "requests": 8, "unavailableRequests": 0,
      "last": ["status": "available", "inputTokens": 14900, "outputTokens": 320, "totalTokens": 15220],
      "totals": ["inputTokens": 140000, "outputTokens": 3250, "totalTokens": 143250],
    ]
    var fields: [String: Any] = [
      "schemaVersion": 1, "version": version, "state": "ready",
      "capabilities": ["integration-toggle-v1", "native-uninstall-v1", "token-usage-v2", "token-usage-reset-v1"],
      "desktop": ["status": desktopStatus], "installation": ["status": "installed"],
      "managedConfig": ["status": "installed"], "service": ["status": "running"],
      "compatibility": ["status": "compatible"], "accountCache": ["status": "ready"],
      "integration": ["status": "pickermux"], "recovery": ["status": "idle"], "issues": [],
      "actions": actions ?? ["refresh", "full-refresh", "open", "diagnose", "certify", "recover", "usage-reset"],
      "tokenUsage": ["schemaVersion": 2, "status": "available", "resetAt": NSNull(), "providers": providers ?? [syntheticProvider]],
    ]
    if let performance {
      fields["tokenPerformance"] = performance
      fields["capabilities"] = ["integration-toggle-v1", "native-uninstall-v1", "token-usage-v2", "token-usage-reset-v1", "token-performance-v1"]
    }
    if let providerStatus {
      fields["providerConfiguration"] = ["status": providerStatus.rawValue]
      fields["capabilities"] = ["integration-toggle-v1", "native-uninstall-v1",
        "native-only-lmstudio-setup-v1", "token-usage-v2", "token-usage-reset-v1"] +
        (performance == nil ? [] : ["token-performance-v1"])
    }
    if let localProviderStatus, var capabilities = fields["capabilities"] as? [String] {
      fields["localProviderKind"] = localProviderStatus.rawValue
      capabilities.insert("local-provider-setup-v1", at: 3)
      fields["capabilities"] = capabilities
    }
    return try CompanionSnapshot.decode(JSONSerialization.data(withJSONObject: fields))
  }

  private func tokenUsageHeight(_ snapshot: CompanionSnapshot) -> CGFloat {
    let host = NSHostingView(rootView: TokenUsageView(snapshot: snapshot).frame(width: 292).padding(14))
    settle(host)
    return host.fittingSize.height
  }

  private func assertViewport<V: View>(_ host: NSHostingView<V>, measurements: Measurements,
                                             file: StaticString = #filePath, line: UInt = #line) {
    settle(host)
    let fitting = host.fittingSize
    XCTAssertEqual(fitting.width, 320, accuracy: 0.5, file: file, line: line)
    XCTAssertGreaterThan(fitting.height, 0, file: file, line: line)
    XCTAssertLessThanOrEqual(fitting.height, 520, file: file, line: line)
    XCTAssertEqual(Set(measurements.viewportSizes.keys), Set(["minimum", "tiny", "ideal", "maximum"]), file: file, line: line)
    for (proposal, size) in measurements.viewportSizes {
      XCTAssertEqual(size.width, 320, accuracy: 0.5, "Width under \(proposal) proposal", file: file, line: line)
      XCTAssertEqual(size.height, fitting.height, accuracy: 0.5, "Height under \(proposal) proposal", file: file, line: line)
    }
  }

  private func assertFixedViewport<V: View>(_ host: NSHostingView<V>, measurements: Measurements,
                                             width: CGFloat, height: CGFloat,
                                             file: StaticString = #filePath, line: UInt = #line) {
    settle(host)
    let fitting = host.fittingSize
    XCTAssertEqual(fitting.width, width, accuracy: 0.5, file: file, line: line)
    XCTAssertEqual(fitting.height, height, accuracy: 0.5, file: file, line: line)
    XCTAssertEqual(Set(measurements.viewportSizes.keys), Set(["minimum", "tiny", "ideal", "maximum"]), file: file, line: line)
    for (proposal, size) in measurements.viewportSizes {
      XCTAssertEqual(size.width, width, accuracy: 0.5, "Width under \(proposal) proposal", file: file, line: line)
      XCTAssertEqual(size.height, height, accuracy: 0.5, "Height under \(proposal) proposal", file: file, line: line)
    }
  }

  private func settle<V: View>(_ host: NSHostingView<V>) {
    for _ in 0..<5 {
      host.frame = CGRect(origin: .zero, size: host.fittingSize)
      host.layoutSubtreeIfNeeded()
      RunLoop.main.run(until: Date().addingTimeInterval(0.01))
    }
    host.frame = CGRect(origin: .zero, size: host.fittingSize)
    host.layoutSubtreeIfNeeded()
  }

  private func findScrollView(_ view: NSView) -> NSScrollView? {
    if let scroll = view as? NSScrollView { return scroll }
    return view.subviews.lazy.compactMap(findScrollView).first
  }
}

@MainActor
private final class ExpandingMenuState: ObservableObject {
  @Published var expanded = false
}

private struct ExpandingMenuContent: View {
  @ObservedObject var state: ExpandingMenuState

  var body: some View {
    VStack(spacing: 0) {
      Text("Synthetic header").frame(height: 30)
      if state.expanded {
        ForEach(0..<40) { index in Text("Synthetic expanded row \(index)").frame(height: 30) }
      }
    }
  }
}

private final class Measurements {
  var viewportSizes: [String: CGSize] = [:]
  var contentSize: CGSize?
}

private struct ViewportProbe: Layout {
  let measurements: Measurements

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    measurements.viewportSizes = [
      "minimum": subviews[0].sizeThatFits(.zero),
      "tiny": subviews[0].sizeThatFits(ProposedViewSize(width: 10, height: 10)),
      "ideal": subviews[0].sizeThatFits(.unspecified),
      "maximum": subviews[0].sizeThatFits(.infinity),
    ]
    return subviews[0].sizeThatFits(proposal)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
  }
}

private struct ContentProbe: Layout {
  let measurements: Measurements

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let size = subviews[0].sizeThatFits(proposal)
    measurements.contentSize = size
    return size
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
  }
}


private actor OllamaMenuExecutor: CompanionExecuting {
  private let thinkingStarted: XCTestExpectation
  private let revoked: XCTestExpectation
  private let completesRequest: Bool
  private(set) var requests: [Bool] = []
  private var pendingThinking: CheckedContinuation<Void, Never>?

  init(thinkingStarted: XCTestExpectation, revoked: XCTestExpectation, completesRequest: Bool = false) {
    self.thinkingStarted = thinkingStarted
    self.revoked = revoked
    self.completesRequest = completesRequest
  }

  func run(executable: URL, arguments: [String], input: Data?, environment: [String: String], timeout: TimeInterval) async throws -> ProcessOutput {
    guard arguments.suffix(2) == ["companion", "ollama-progress"], let input,
          let request = try JSONSerialization.jsonObject(with: input) as? [String: Any],
          let showsThinking = request["showThinking"] as? Bool else {
      throw CompanionFailure.incompatibleProtocol
    }
    requests.append(showsThinking)
    if showsThinking {
      if completesRequest && requests == [false, true, true] {
        return ProcessOutput(stdout: try ollamaProgressSample(), exitCode: 0)
      }
      await withCheckedContinuation { continuation in
        pendingThinking = continuation
        thinkingStarted.fulfill()
      }
    } else if requests == [false, true, false] || requests == [false, true, true, false] {
      revoked.fulfill()
    }
    var row: [String: Any] = ["phase": "thinking", "elapsedMs": 1000]
    if showsThinking {
      row["thinking"] = "Synthetic thinking"
      row["thinkingTruncated"] = false
    }
    return ProcessOutput(stdout: try ollamaProgressSample(activeRequests: 1, request: row), exitCode: 0)
  }

  func finishThinking() {
    pendingThinking?.resume()
    pendingThinking = nil
  }
}

private func ollamaProgressSample(activeRequests: Int = 0, request: [String: Any]? = nil) throws -> Data {
  try JSONSerialization.data(withJSONObject: [
    "schemaVersion": 1, "ok": true, "code": "OK",
    "data": ["schemaVersion": 1, "activeRequests": activeRequests, "request": request as Any? ?? NSNull()],
  ])
}
