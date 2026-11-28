import SwiftUI
#if SWIFT_PACKAGE
import PickerMuxCompanionCore
#endif

@MainActor
struct LocalProviderConfigView: View {
  @ObservedObject var controller: CompanionController
  @State private var selected: LocalProviderKind = .lmstudio
  @State private var lmStudioPort = "1234"
  @State private var ollamaPort = "11434"
  @State private var ollamaModels = [ModelDraft()]
  @State private var loadedDrafts = false

  init(controller: CompanionController) {
    self.controller = controller
    _selected = State(initialValue: controller.localProviderSnapshot?.localProviderKind?.provider ?? .lmstudio)
  }

  private struct ModelDraft: Identifiable {
    let id = UUID()
    var tag = ""
    var context = "4096"
  }

  private var snapshot: CompanionSnapshot? { controller.localProviderSnapshot }
  private var activeProvider: LocalProviderKind? {
    snapshot?.integration.status == "pickermux" ? snapshot?.localProviderKind?.provider : nil
  }
  private var offersSettings: Bool { snapshot?.actions.contains(.localProviderSettings) == true }
  private var port: Binding<String> { selected == .ollama ? $ollamaPort : $lmStudioPort }

  private var enteredProfile: LocalProviderProfile? {
    guard let number = Int(port.wrappedValue), String(number) == port.wrappedValue else { return nil }
    var models: [LocalProviderModel]?
    if selected == .ollama {
      let parsed = ollamaModels.compactMap { draft -> LocalProviderModel? in
        guard let context = Int(draft.context), String(context) == draft.context else { return nil }
        return LocalProviderModel(id: draft.tag, contextWindow: context)
      }
      guard parsed.count == ollamaModels.count else { return nil }
      models = parsed
    }
    let profile = LocalProviderProfile(kind: selected, port: number, models: models)
    return profile.isValid ? profile : nil
  }

  private var canEdit: Bool {
    controller.activityAllowed && controller.busy == nil && !controller.isLoadingLocalProviders &&
      ["stopped", "closed"].contains(controller.snapshot?.desktop.status ?? "") &&
      snapshot?.actions.contains(.localProviderPreview) == true &&
      snapshot?.actions.contains(.localProviderApply) == true
  }

  private var matchesActiveProfile: Bool {
    activeProvider == selected && enteredProfile != nil &&
      controller.localProviderSettings?.profile(selected) == enteredProfile
  }

  var body: some View {
    GroupBox("Local provider") {
      VStack(alignment: .leading, spacing: 12) {
        HStack(alignment: .top, spacing: 10) {
          ForEach(LocalProviderKind.allCases) { kind in
            providerOption(kind)
          }
        }
        if snapshot?.localProviderKind == .custom {
          guidance("This picker uses a custom configuration. Manage its providers with the PickerMux CLI.")
        } else {
          Text(selected == .ollama
               ? "Run Ollama 0.18.1 or newer with ollama serve or the Ollama app. Add your exact local text-model tags."
               : "Start the LM Studio server and load the models you want in Codex.")
            .font(.callout)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
          if snapshot?.supportsLocalProviderSetup == true && snapshot?.localProviderKind != .unknown {
            settingsForm
          }
          if let notice = stateGuidance {
            guidance(notice)
          }
        }
        if [.localProviderPreview, .localProviderApply].contains(controller.busy) {
          HStack(spacing: 8) {
            ProgressView().controlSize(.small)
            Text(controller.message).font(.callout).fixedSize(horizontal: false, vertical: true)
          }
        }
        if let notice = controller.operationNotice,
           [.localProviderPreview, .localProviderApply].contains(controller.operationNoticeAction) {
          Text(notice)
            .font(.callout)
            .foregroundStyle(controller.operationFailed ? Color.red : .primary)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .task(id: controller.localProviderStatusIdentity) {
      await controller.loadLocalProviderSettings()
      if !loadedDrafts { loadDrafts(controller.localProviderSettings) }
    }
    .onChange(of: controller.localProviderSettings) { settings in
      loadDrafts(settings)
    }
  }

  private func providerOption(_ kind: LocalProviderKind) -> some View {
    let isActive = activeProvider == kind
    let isSelected = selected == kind
    return Button {
      selected = kind
    } label: {
      VStack(alignment: .leading, spacing: 7) {
        HStack(spacing: 5) {
          Image(systemName: kind == .lmstudio ? "macwindow" : "terminal")
            .foregroundStyle(isSelected ? Color.accentColor : Color.secondary)
          Text(kind.title).font(.callout.weight(.semibold))
          Spacer(minLength: 2)
          if isActive {
            Image(systemName: "checkmark.circle.fill")
              .foregroundStyle(Color.accentColor)
              .accessibilityHidden(true)
          }
        }
        Text(kind.endpoint)
          .font(.system(size: 11, design: .monospaced))
          .foregroundStyle(.secondary)
      }
      .padding(10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(isSelected ? Color.accentColor.opacity(0.11) : Color.secondary.opacity(0.07),
                  in: RoundedRectangle(cornerRadius: 9))
      .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(
        isSelected ? Color.accentColor : Color.secondary.opacity(0.19), lineWidth: 1))
      .contentShape(RoundedRectangle(cornerRadius: 9))
    }
    .buttonStyle(.plain)
    .accessibilityLabel("\(kind.title), \(kind.endpoint)")
    .accessibilityValue(isActive ? "Configured provider" : "Available preset")
    .accessibilityAddTraits(isSelected ? .isSelected : [])
    .help(isActive ? "Configured provider" : "Show \(kind.title) settings")
  }

  private var settingsForm: some View {
    VStack(alignment: .leading, spacing: 9) {
      VStack(alignment: .leading, spacing: 7) {
        HStack {
          Text("Loopback port").font(.callout)
          TextField("Port", text: port, prompt: Text(String(selected.defaultPort)))
            .textFieldStyle(.roundedBorder)
            .font(.system(.callout, design: .monospaced))
            .frame(width: 76)
          Text("127.0.0.1").font(.system(.caption, design: .monospaced)).foregroundStyle(.secondary)
        }
        if selected == .ollama {
          HStack {
            Text("Model tag").frame(maxWidth: .infinity, alignment: .leading)
            Text("Context tokens").frame(width: 92, alignment: .leading)
            Color.clear.frame(width: 20, height: 1).accessibilityHidden(true)
          }
          .font(.caption.weight(.medium))
          .foregroundStyle(.secondary)
          ForEach($ollamaModels) { $draft in
            HStack(spacing: 6) {
              TextField("Exact Ollama model tag", text: $draft.tag, prompt: Text("gemma3:4b"))
              TextField("Context tokens", text: $draft.context).frame(width: 92)
              Button {
                ollamaModels.removeAll { $0.id == draft.id }
              } label: {
                Image(systemName: "minus.circle").frame(width: 18)
              }
              .buttonStyle(.borderless)
              .accessibilityLabel("Remove model")
              .disabled(ollamaModels.count == 1)
            }
            .textFieldStyle(.roundedBorder)
            .font(.system(.callout, design: .monospaced))
          }
          Button {
            ollamaModels.append(ModelDraft())
          } label: {
            Label("Add model", systemImage: "plus")
          }
          .disabled(ollamaModels.count >= 16)
        }
      }
      .disabled(!canEdit)
      HStack(spacing: 10) {
        Button(activeProvider == selected ? "Review changes…" : "Review & use \(selected.title)…") {
          if let profile = enteredProfile { controller.useLocalProvider(profile) }
        }
        .buttonStyle(.borderedProminent)
        .disabled(!canEdit || enteredProfile == nil || matchesActiveProfile)
        if matchesActiveProfile {
          Text("Already configured").font(.caption).foregroundStyle(.secondary)
        } else if controller.isLoadingLocalProviders {
          ProgressView().controlSize(.small).accessibilityLabel("Reading provider settings")
        }
      }
      if let error = controller.localProviderLoadError {
        guidance(error)
        Button("Reload provider settings") {
          Task { await controller.loadLocalProviderSettings() }
        }
        .disabled(!offersSettings || controller.isLoadingLocalProviders || controller.busy != nil)
      }
    }
  }

  private var stateGuidance: String? {
    guard let snapshot else { return "Check PickerMux status to set up a local provider." }
    if [.localProviderPreview, .localProviderApply].contains(controller.busy) { return nil }
    if !snapshot.supportsLocalProviderSetup {
      if controller.isLoadingLocalProviders { return "Reading the local provider settings…" }
      return "Update the installed backend in Config to choose a local provider here."
    }
    if ["running", "open"].contains(controller.snapshot?.desktop.status ?? "") {
      return "Fully quit Codex with Command-Q before changing the provider."
    }
    if snapshot.state == "inactive" {
      return "Turn on Use PickerMux in Codex before changing the provider."
    }
    if !snapshot.actions.contains(.localProviderApply) {
      return "Check Status and resolve any pending setup or recovery before changing the provider."
    }
    if canEdit && enteredProfile == nil && selected == .ollama {
      return "Enter distinct tags including the colon and tag. Choose 1,024–262,144 context tokens within each model’s limit."
    }
    if canEdit && enteredProfile == nil { return "Enter a loopback port from 1 to 65,535." }
    if snapshot.hasRetainedLocalProviderRecovery {
      return "Confirming the provider also restores the paused PickerMux setup."
    }
    return nil
  }

  private func guidance(_ message: String) -> some View {
    Text(message).font(.caption).foregroundStyle(.secondary)
      .fixedSize(horizontal: false, vertical: true)
  }

  private func loadDrafts(_ settings: LocalProviderSettings?) {
    guard let settings else { return }
    if !loadedDrafts, let active = settings.localProviderKind.provider { selected = active }
    if let lm = settings.profile(.lmstudio) { lmStudioPort = String(lm.port) }
    if let ollama = settings.profile(.ollama), let models = ollama.models {
      ollamaPort = String(ollama.port)
      ollamaModels = models.map { ModelDraft(tag: $0.id, context: String($0.contextWindow)) }
    }
    loadedDrafts = true
  }
}
