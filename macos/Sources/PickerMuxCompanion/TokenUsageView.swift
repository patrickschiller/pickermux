import AppKit
import SwiftUI
#if SWIFT_PACKAGE
import PickerMuxCompanionCore
#endif

struct OllamaActivityView: View {
  let progress: OllamaLiveProgress?
  @Binding var showsThinking: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack(spacing: 8) {
        Text("Ollama activity")
          .font(.system(size: 12, weight: .semibold))
          .accessibilityAddTraits(.isHeader)
        Spacer(minLength: 0)
        Toggle("Show thinking", isOn: $showsThinking)
          .toggleStyle(.switch)
          .controlSize(.mini)
          .disabled(progress == nil && !showsThinking)
          .help("Show the thinking Ollama supplies for the current request while this menu is open.")
      }

      if let request = progress?.request {
        HStack(spacing: 6) {
          ProgressView()
            .controlSize(.small)
            .accessibilityHidden(true)
          Text(phaseLabel(for: request))
          Spacer(minLength: 0)
          let elapsed = Duration.milliseconds(request.elapsedMs).formatted(.time(pattern: .minuteSecond))
          Text(elapsed)
            .monospacedDigit()
            .accessibilityLabel("Elapsed time")
            .accessibilityValue(elapsed)
        }
        if let estimate = request.outputTokenEstimate {
          HStack(spacing: 7) {
            Text("≈\(estimate.formatted(.number)) output tokens")
            Spacer(minLength: 0)
            if let rate = request.outputTokensPerSecond {
              let formatted = rate.formatted(.number.precision(.fractionLength(1)))
              Text("≈\(formatted) tokens/s avg.")
            }
          }
          .monospacedDigit()
          .help("Estimates from streamed text. The rate averages delivery between observed samples. Token usage shows Ollama’s reported counts and speed after the request.")
        }
        if let activeRequests = progress?.activeRequests, activeRequests > 1 {
          Text("\(activeRequests) active Ollama requests · Showing the latest")
        }
        if showsThinking {
          thinking(for: request)
        }
      } else {
        Text(progress == nil ? "Live activity is unavailable." : "No active Ollama request.")
      }
    }
    .font(.system(size: 11))
    .padding(10)
    .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 11))
    .overlay {
      RoundedRectangle(cornerRadius: 11)
        .strokeBorder(.primary.opacity(0.10))
        .allowsHitTesting(false)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func phaseLabel(for request: OllamaLiveRequest) -> String {
    switch request.phase {
    case .preparing: return "Preparing"
    case .thinking: return "Thinking"
    case .responding: return "Responding"
    case .toolCall: return "Preparing a tool call"
    }
  }

  @ViewBuilder
  private func thinking(for request: OllamaLiveRequest) -> some View {
    if let thinking = request.thinking, !thinking.isEmpty {
      ScrollView {
        Text(verbatim: thinking)
          .font(.system(size: 11, design: .monospaced))
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(6)
      }
      .frame(height: 112)
      .background(.quaternary, in: RoundedRectangle(cornerRadius: 6))
      .accessibilityLabel("Ollama thinking")
      if request.thinkingTruncated == true {
        Text("Thinking display limit reached.")
          .foregroundStyle(.secondary)
      }
    } else {
      Text("Ollama has not sent thinking text for this request.")
        .foregroundStyle(.secondary)
    }
  }
}

struct TokenUsageView: View {
  let snapshot: CompanionSnapshot

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Token usage")
        .font(.system(size: 12, weight: .semibold))
        .foregroundStyle(.secondary)
        .accessibilityAddTraits(.isHeader)
      if let usage = snapshot.tokenUsage {
        let providers = CompanionPresentation.visibleTokenProviders(usage.providers)
        if usage.status == .unavailable {
          notice("Token usage is unavailable. Check the bridge status.")
        } else if providers.isEmpty {
          notice("No model requests yet.")
        } else {
          ForEach(providers) { provider in
            ProviderTokenCard(
              provider: provider,
              accumulatedTitle: usage.isPersistent ? "Since reset" : "Since bridge start",
              rate: TokenRateReading(provider: provider, snapshot: snapshot)
            )
          }
          notice(usage.isPersistent ? "Saved across restarts · Reset in Config" : "Counts reset when the bridge restarts.")
        }
      } else {
        notice("Token usage is unavailable. Update the installed PickerMux backend to enable it.")
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func notice(_ text: String) -> some View {
    Text(text)
      .font(.system(size: 11))
      .foregroundStyle(.secondary)
      .fixedSize(horizontal: false, vertical: true)
  }
}

struct TokenRateReading {
  let rate: Double
  let isGeneration: Bool

  static let requestRateLabel = "Request rate"
  static let requestRateHelp = "Output tokens per second over the entire last model request, including prompt processing and network transfer. The measurement resets when the bridge restarts."

  init?(provider: ProviderTokenUsage, snapshot: CompanionSnapshot) {
    if let rate = CompanionPresentation.outputSpeed(for: provider, in: snapshot) {
      self.rate = rate
      self.isGeneration = true
    } else if let rate = CompanionPresentation.requestSpeed(for: provider, in: snapshot) {
      self.rate = rate
      self.isGeneration = false
    } else {
      return nil
    }
  }

  var label: String {
    isGeneration ? CompanionPresentation.outputSpeedLabel : Self.requestRateLabel
  }

  var help: String {
    isGeneration ? CompanionPresentation.outputSpeedHelp : Self.requestRateHelp
  }
}

private struct ProviderTokenCard: View {
  let provider: ProviderTokenUsage
  let accumulatedTitle: String
  let rate: TokenRateReading?

  private var title: String {
    switch provider.providerId {
    case "lmstudio": return "LM Studio"
    case "ollama": return "Ollama"
    default: return provider.providerId
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 9) {
      HStack(alignment: .center, spacing: 8) {
        Text(title)
          .font(.system(size: 15, weight: .semibold))
          .lineLimit(1)
          .truncationMode(.middle)
          .accessibilityAddTraits(.isHeader)
          .help(title)
        Spacer(minLength: 0)
        if let rate {
          TokenRateBadge(reading: rate)
        }
      }
      TokenUsageSummary(title: "Last model request", counts: provider.last.counts)
      Divider()
      TokenUsageSummary(title: accumulatedTitle, counts: provider.displayTotals)
      if let note = provider.missingUsageMessage {
        noteText(note)
      }
      if provider.totals == nil && provider.requests > provider.unavailableRequests {
        noteText("The accumulated counts exceeded the supported limit and are unavailable.")
      }
    }
    .padding(10)
    .background {
      RoundedRectangle(cornerRadius: 11)
        .fill(Color(nsColor: .controlBackgroundColor))
    }
    .overlay {
      RoundedRectangle(cornerRadius: 11)
        .strokeBorder(.primary.opacity(0.10))
        .allowsHitTesting(false)
    }
  }

  private func noteText(_ text: String) -> some View {
    Text(text)
      .font(.system(size: 11))
      .foregroundStyle(.secondary)
      .fixedSize(horizontal: false, vertical: true)
  }
}

private struct TokenUsageSummary: View {
  let title: String
  let counts: TokenUsageCounts?

  private let inputColor = Color(nsColor: .systemIndigo)
  private let outputColor = Color(nsColor: .systemTeal)

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 6) {
        Text(title).foregroundStyle(.secondary).fixedSize()
        Spacer(minLength: 0)
        if let counts {
          Text("\(counts.totalTokens.formatted(.number)) total")
            .fontWeight(.semibold)
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.75)
            .layoutPriority(1)
        } else {
          Text("Unavailable").foregroundStyle(.secondary)
        }
      }
      .font(.system(size: 11))
      if let counts {
        splitBar(counts)
        HStack(alignment: .top, spacing: 8) {
          metric("Input", count: counts.inputTokens, color: inputColor)
          Spacer(minLength: 0)
          metric("Output", count: counts.outputTokens, color: outputColor)
        }
      }
    }
    .help(accessibleCounts)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(title)
    .accessibilityValue(accessibleCounts)
  }

  private var accessibleCounts: String {
    guard let counts else { return "Unavailable" }
    return "Input \(counts.inputTokens.formatted(.number)), output \(counts.outputTokens.formatted(.number)), total \(counts.totalTokens.formatted(.number)) tokens"
  }

  private func splitBar(_ counts: TokenUsageCounts) -> some View {
    GeometryReader { geometry in
      if counts.totalTokens > 0 {
        let width = geometry.size.width
        let inputWidth = width * (CGFloat(counts.inputTokens) / CGFloat(counts.totalTokens))
        HStack(spacing: 0) {
          Rectangle().fill(inputColor).frame(width: inputWidth)
          Rectangle().fill(outputColor).frame(width: width - inputWidth)
        }
      } else {
        Rectangle().fill(.quaternary)
      }
    }
    .frame(height: 6)
    .clipShape(Capsule())
    .accessibilityHidden(true)
  }

  private func metric(_ label: String, count: Int, color: Color) -> some View {
    HStack(spacing: 4) {
      Circle().fill(color).frame(width: 6, height: 6)
      Text(label).foregroundStyle(.secondary).fixedSize()
      Text(count.formatted(.number))
        .foregroundStyle(.primary)
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .layoutPriority(1)
    }
    .font(.system(size: 11, weight: .medium))
  }
}

private struct TokenRateBadge: View {
  let reading: TokenRateReading
  private let tint = Color(nsColor: .systemBlue)

  private var formattedRate: String {
    reading.rate.formatted(.number.precision(.fractionLength(1)))
  }

  var body: some View {
    VStack(alignment: .trailing, spacing: 2) {
      Label(reading.label, systemImage: "speedometer")
        .font(.system(size: 10, weight: .medium))
        .foregroundStyle(.secondary)
      HStack(alignment: .firstTextBaseline, spacing: 3) {
        Text(formattedRate)
          .font(.system(size: 16, weight: .semibold, design: .rounded))
          .monospacedDigit()
          .lineLimit(1)
          .minimumScaleFactor(0.68)
          .layoutPriority(1)
        Text("tokens/s")
          .font(.system(size: 10, weight: .medium))
          .foregroundStyle(.secondary)
          .fixedSize()
      }
    }
    .padding(.horizontal, 8)
    .padding(.vertical, 5)
    .background(tint.opacity(0.11), in: RoundedRectangle(cornerRadius: 7))
    .frame(maxWidth: 160, alignment: .trailing)
    .help("\(formattedRate) tokens/s. \(reading.help)")
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(reading.label)
    .accessibilityValue("\(formattedRate) tokens per second")
  }
}
