# nvda-indent-nav-accessibility README

VSCode extension that improves accessibility of NVDA IndentNav add-on.
[Extension page](https://marketplace.visualstudio.com/items?itemName=TonyMalykh.nvda-indent-nav-accessibility).
This add-on is for visually impaired people that use [NVDA screenreader](https://www.nvaccess.org/download/) in conjunction with [IndentNav add-on](https://github.com/mltony/nvda-indent-nav/) version 2.0 or later.
As of 2024, builtin VSCode accessibility only exposes 500 lines of code via accessibility API.
This extension serves as an enhanced accessibility API and exposes the entire file being edited to screenreaders.
This extension creates a named pipe and acts as a server communicating with clients via JSON.

## Requirements

This extension only works with NVDA add-on IndentNav version 2.0 or later (including the Linux/Linda port).

## Building and installing on Linux

```bash
cd vscode-extension
npm install
npm run package
npx @vscode/vsce package
code --install-extension nvda-indent-nav-accessibility-1.0.0.vsix
```

On Linux, the extension listens on a Unix domain socket at `${XDG_RUNTIME_DIR:-/tmp}/VSCodeIndentNavBridge<pid>` (mode `0600`) and cleans it up on deactivation.

## Debugging

On Linux, verify the socket exists:
```bash
ls -l "${XDG_RUNTIME_DIR:-/tmp}"/VSCodeIndentNavBridge*
```

On Windows, verify the named pipe in PowerShell:
```
[System.IO.Directory]::GetFiles("\\.\\pipe\\") | Where-Object { $_.StartsWith("\\.\\pipe\\VSCodeIndentNavBridge") }
```
If command output is not empty, this means that extension has loaded successfully, created its bridge socket/pipe, and is ready to listen for incoming connections from IndentNav.

## Release Notes

### 1.0.0

Initial release.
