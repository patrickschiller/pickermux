cask "pickermux" do
  version "0.54.2"
  sha256 "2d5594e330525d426d2cd16b54f2dff236d477839aa7a8017bd94ae24d242254"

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
