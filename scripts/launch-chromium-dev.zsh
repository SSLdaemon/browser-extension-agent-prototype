#!/usr/bin/env zsh
set -euo pipefail

repo_dir="${0:A:h:h}"
extension_dir="${repo_dir}/.output/chromium-mv3-dev"
profile_dir="${repo_dir}/.wxt/chromium-profile"

if [[ ! -r "${extension_dir}/manifest.json" ]]; then
  print -u2 "Missing extension manifest: ${extension_dir}/manifest.json"
  print -u2 "Start the WXT dev server first, then run this launcher again."
  print -u2 "  WXT_WEB_EXT_DISABLED=1 npx --yes pnpm@10.12.4 dev:chrome"
  exit 1
fi

mkdir -p "${profile_dir}"

extra_args=()
if [[ -n "${CHROMIUM_REMOTE_DEBUGGING_PORT:-}" ]]; then
  extra_args+=("--remote-debugging-port=${CHROMIUM_REMOTE_DEBUGGING_PORT}")
fi

print "Loading extension from: ${extension_dir}"

exec chromium \
  "--user-data-dir=${profile_dir}" \
  "--disable-extensions-except=${extension_dir}" \
  "--load-extension=${extension_dir}" \
  "--disable-features=DisableLoadExtensionCommandLineSwitch" \
  "--ozone-platform=x11" \
  "--disable-gpu" \
  "--no-first-run" \
  "--no-default-browser-check" \
  "${extra_args[@]}" \
  "about:blank"
