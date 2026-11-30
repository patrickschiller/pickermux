import Foundation

public func companionActionResultMessage(_ result: CompanionResult, action: CompanionAction) -> String {
  guard result.ok else { return companionActionFailureMessage(result.code) }
  if result.certificationIncomplete {
    return "PickerMux is installed, but model certification is incomplete. Keep configured provider models available and choose Certify models to retry."
  }
  if let update = result.update {
    if ["updated", "installed"].contains(update.status) {
      return "PickerMux was updated. Open Codex after reviewing the status; install the matching companion app when its version changes."
    }
    if update.status == "available", let version = update.targetVersion { return "PickerMux \(version) is available." }
    if update.status == "current" { return "PickerMux is up to date." }
    return "Update information is unavailable."
  }
  switch action {
  case .refresh:
    return result.restartRequired ? "Picker refreshed. Reopen Codex to load the updated picker." : "Picker refreshed."
  case .fullRefresh:
    guard result.recoveryStart?.action == action.rawValue else { return companionActionFailureMessage("ACTION_FAILED") }
    return "Full refresh started. Its progress is shown in Installation details in Config."
  case .open: return "Codex opened."
  case .diagnose: return "Installation checks passed."
  case .certify: return "Model certification completed. Reopen Codex to load the certified picker."
  case .recover:
    guard result.recoveryStart?.action == action.rawValue else { return companionActionFailureMessage("ACTION_FAILED") }
    return "Repair started. Its progress is shown in Installation details in Config."
  case .configurationApply: return "PickerMux setup completed. Reopen Codex to load the picker."
  case .lmStudioDefaultPreview: return "LM Studio model setup is ready for confirmation."
  case .lmStudioDefaultApply:
    return "LM Studio models are enabled. Fully quit and reopen Codex to load them in the model picker."
  case .localProviderSettings: return "Local provider settings loaded."
  case .localProviderPreview: return "The local provider is ready for review."
  case .localProviderApply: return "Local provider configured. Reopen Codex to load its models."
  case .integrationDeactivate:
    return "PickerMux was turned off. Fully quit and reopen Codex to load its native picker. The app and PickerMux configuration remain installed."
  case .configurationPreview: return "Setup reviewed. Turn on Use PickerMux in Codex to install and activate it."
  case .usageReset: return "Accumulated token counts reset. Last model request is unchanged."
  case .uninstall: return "PickerMux was removed. Reopen Codex to load its native picker."
  case .uninstallPreview: return "Complete removal is ready for review."
  case .update, .updateCheck: return "Update check completed."
  }
}
