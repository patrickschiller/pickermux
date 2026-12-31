cask "pickermux" do
  version "0.56.0"
  sha256 "679135e409f522da5f45153672acda15980b7aa6db8f691baf1cee6294377f66"

  url "https://github.com/patrickschiller/pickermux/releases/download/v#{version}/PickerMux-macos-universal.dmg"
  name "PickerMux"
  desc "Use local and remote models in Codex Desktop"
  homepage "https://github.com/patrickschiller/pickermux"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on formula: "node"
  depends_on macos: :ventura

  app "PickerMux.app"

  uninstall quit: "com.pickermux.companion"

  caveats <<~EOS
    Open PickerMux to review and activate the Codex integration.
    After upgrading the app, fully quit Codex and choose
    Config → Update installed backend… in PickerMux.
    For complete removal, use Config → Remove PickerMux completely…
    before uninstalling the cask.
  EOS
end
