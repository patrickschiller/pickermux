import path from "node:path";

import { CompanionControlError, parseCompanionRequest } from "./companion-control.mjs";
import { compareVersions, verifyPinnedBundledProviderSource } from "./distribution-installer.mjs";
import { LOCAL_PROVIDER_KINDS } from "./local-provider-setup.mjs";

const READ_ONLY = new Set(["diagnose", "update-check", "configuration-preview", "lmstudio-default-preview", "local-provider-settings", "local-provider-preview", "uninstall-preview"]);
const STOPPED_DESKTOP = new Set(["refresh", "certify", "update", "configuration-apply", "lmstudio-default-preview", "lmstudio-default-apply", "local-provider-preview", "local-provider-apply", "integration-deactivate", "uninstall-preview", "uninstall"]);
const RECEIPT_ACTIVE_ONLY = new Set(["lmstudio-default-preview", "lmstudio-default-apply"]);
const LOCAL_PROVIDER_ACTIONS = new Set(["local-provider-settings", "local-provider-preview", "local-provider-apply"]);

function unavailable(snapshot, action) {
  if (snapshot.recovery.status === "pending") return "RECOVERY_PENDING";
  if (STOPPED_DESKTOP.has(action) && snapshot.desktop.status === "running") return "CODEX_RUNNING";
  if (snapshot.managedConfig.status === "deactivated-changed" && ["uninstall", "uninstall-preview"].includes(action)) return "CONFIGURATION_CONFLICT";
  if (["modified", "inconsistent", "invalid-state", "unreadable-config", "orphaned-managed-block", "suspension-conflict", "integration-conflict"].includes(snapshot.managedConfig.status) || snapshot.integration.status === "conflict") return "CONFIGURATION_CONFLICT";
  if (["uninstall", "uninstall-preview"].includes(action)) return "UNINSTALL_PREFLIGHT_FAILED";
  if (snapshot.accountCache.status === "refresh-required") return "ACCOUNT_CACHE_REFRESH_REQUIRED";
  if (snapshot.compatibility.status === "update-required") return "UPDATE_REQUIRED";
  return "ACTION_FAILED";
}

/** The status is authoritative at execution time, never supplied by the GUI. */
export async function executeCompanionAction(request, {
  statusImpl,
  validateDistributionImpl,
  sourceRoot,
  distributionPaths,
  withLockImpl,
  handlers,
  bundledManifestSha256,
  verifyBundledSourceImpl = verifyPinnedBundledProviderSource,
  onProgress = () => {},
} = {}) {
  const parsed = parseCompanionRequest(typeof request === "string" ? request : JSON.stringify(request));
  const { action } = parsed;
  if (typeof handlers?.[action] !== "function" || typeof statusImpl !== "function") throw new CompanionControlError("INVALID_REQUEST");
  const invoke = async () => {
    const snapshot = await statusImpl();
    if (!snapshot.actions.includes(action)) throw new CompanionControlError(unavailable(snapshot, action));
    if (STOPPED_DESKTOP.has(action) && snapshot.desktop.status !== "stopped") throw new CompanionControlError("CODEX_RUNNING");
    // Bundled bootstrap may set up a distribution, but cannot control another
    // installed CLI's service or launch a recovery worker on its behalf.
    const localProvider = LOCAL_PROVIDER_ACTIONS.has(action);
    const freshLocalProvider = localProvider && snapshot.installation.status === "not-installed";
    const requiresInstalledSource = localProvider
      ? !freshLocalProvider
      : (!READ_ONLY.has(action) && action !== "configuration-apply") ||
        action === "uninstall-preview" || RECEIPT_ACTIVE_ONLY.has(action);
    let providerUpgrade;
    if (requiresInstalledSource) {
      const distribution = await validateDistributionImpl({ paths: distributionPaths });
      if (distribution?.installed !== true || typeof distribution.activeDirectory !== "string" || typeof sourceRoot !== "string") {
        throw new CompanionControlError("DISTRIBUTION_INVALID");
      }
      if (path.resolve(distribution.activeDirectory) !== path.resolve(sourceRoot)) {
        if (!localProvider || snapshot.integration?.status !== "pickermux" ||
            !["native-only", ...LOCAL_PROVIDER_KINDS].includes(snapshot.localProviderKind) ||
            !Buffer.isBuffer(distribution.raw) || typeof distribution.receipt?.activeVersion !== "string" ||
            typeof bundledManifestSha256 !== "string") throw new CompanionControlError("DISTRIBUTION_INVALID");
        const source = await verifyBundledSourceImpl({ sourceRoot, manifestSha256: bundledManifestSha256 });
        if (compareVersions(source.version, distribution.receipt.activeVersion) <= 0) {
          throw new CompanionControlError("DISTRIBUTION_INVALID");
        }
        providerUpgrade = Object.freeze({
          sourceVersion: source.version,
          sourceSha256: source.sha256,
          installedReceipt: Buffer.from(distribution.raw),
        });
      }
    }
    onProgress({ phase: "started" });
    const result = await handlers[action](parsed, { onProgress, snapshot, providerUpgrade });
    onProgress({ phase: "complete" });
    return result;
  };
  // setup/update and recovery already own their complete installation lock.
  // Acquiring it here would deadlock their existing transactional entry points.
  if (READ_ONLY.has(action) || ["update", "configuration-apply", "lmstudio-default-apply", "local-provider-apply", "full-refresh", "recover", "uninstall"].includes(action)) return invoke();
  if (typeof withLockImpl !== "function") throw new CompanionControlError("INVALID_REQUEST");
  return withLockImpl(distributionPaths, invoke);
}
