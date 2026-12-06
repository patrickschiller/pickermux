import AppKit
import SwiftUI
#if SWIFT_PACKAGE
import PickerMuxCompanionCore
#endif

struct OllamaActivityView: View {
  let progress: OllamaLiveProgress?
  @Binding var showsThinking: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 8) {
        Text("Ollama activity")
          .font(.system(size: 12, weight: .semibold))
          .accessibilityAddTraits(.isHeader)
        Spacer(minLength: 0)
        Toggle("Show thinking", isOn: $showsThinking)
          .toggleStyle(.switch)
          .controlSize(.mini)
          .disabled(progress == nil && !showsThinking)
          .help("Open a separate window for the thinking Ollama streams.")
      }
      OllamaActivityStatus(progress: progress)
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
}

private struct OllamaActivityStatus: View {
  let progress: OllamaLiveProgress?

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 6) {
        if let request = progress?.request {
          ProgressView().controlSize(.small).accessibilityHidden(true)
          Text(phaseLabel(for: request.phase))
          if let activeRequests = progress?.activeRequests, activeRequests > 1 {
            Text("· \(activeRequests) active")
              .foregroundStyle(.secondary)
              .help("Showing the latest active Ollama request.")
              .accessibilityLabel("\(activeRequests) active Ollama requests, showing the latest")
          }
          Spacer(minLength: 0)
          let elapsed = Duration.milliseconds(request.elapsedMs).formatted(.time(pattern: .minuteSecond))
          Text(elapsed)
            .monospacedDigit()
            .accessibilityLabel("Elapsed time")
            .accessibilityValue(elapsed)
        } else {
          Text(progress == nil ? "Live activity is unavailable." : "No active Ollama request.")
            .foregroundStyle(.secondary)
        }
      }
      .frame(maxWidth: .infinity, minHeight: 16, alignment: .leading)

      // Keep the usage cards in place while Ollama begins or finishes streaming.
      ZStack(alignment: .leading) {
        Color.clear.frame(height: 14).accessibilityHidden(true)
        if let estimate = progress?.request?.outputTokenEstimate {
          HStack(spacing: 7) {
            Text("≈\(estimate.formatted(.number)) output tokens")
            Spacer(minLength: 0)
            if let rate = progress?.request?.outputTokensPerSecond {
              let formatted = rate.formatted(.number.precision(.fractionLength(1)))
              Text("≈\(formatted) tokens/s avg.")
            }
          }
          .monospacedDigit()
          .help("Estimates from streamed text. The rate averages delivery between observed samples. Token usage shows Ollama’s reported counts and speed after the request.")
        }
      }
    }
    .lineLimit(1)
  }

  private func phaseLabel(for phase: OllamaLivePhase) -> String {
    switch phase {
    case .preparing: return "Preparing"
    case .thinking: return "Thinking"
    case .responding: return "Responding"
    case .toolCall: return "Preparing a tool call"
    }
  }
}

@MainActor
final class OllamaThinkingWindow: NSObject, NSWindowDelegate {
  let window: NSWindow
  private var onClose: (() -> Void)?

  init(controller: CompanionController, onClose: @escaping () -> Void) {
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 540, height: 380),
      styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    self.onClose = onClose
    super.init()
    window.title = "Ollama Thinking"
    window.isReleasedWhenClosed = false
    window.isRestorable = false
    window.delegate = self
    window.contentView = NSHostingView(rootView: OllamaThinkingView(controller: controller))
    window.contentMinSize = NSSize(width: 380, height: 240)
    window.collectionBehavior.insert(.moveToActiveSpace)
    window.center()
  }

  func dismiss() {
    guard onClose != nil else { return }
    onClose = nil
    window.close()
  }

  func windowWillClose(_ notification: Notification) {
    let callback = onClose
    onClose = nil
    callback?()
  }
}

private struct OllamaThinkingView: View {
  @ObservedObject var controller: CompanionController

  var body: some View {
    let progress = controller.ollamaLiveProgress
    VStack(alignment: .leading, spacing: 12) {
      if let request = progress?.request {
        OllamaActivityStatus(progress: progress)
          .font(.system(size: 11))
        Divider()
        if let thinking = request.thinking {
          ScrollView {
            Text(verbatim: thinking)
              .font(.system(size: 12, design: .monospaced))
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(10)
          }
          .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 8))
          .accessibilityLabel("Ollama thinking")
          if request.thinkingTruncated == true {
            Text("Showing the most recent thinking text.")
              .font(.footnote)
              .foregroundStyle(.secondary)
          }
        } else {
          placeholder("Waiting for thinking text…")
        }
      } else {
        placeholder(progress == nil ? "Live activity is unavailable." : "Waiting for an Ollama request…")
      }
    }
    .padding(16)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private func placeholder(_ label: String) -> some View {
    Text(label)
      .foregroundStyle(.secondary)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}
