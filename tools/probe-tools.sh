#!/usr/bin/env bash
# Which archive/unzip and WSL helpers are available for the upload + bootstrap features.
for b in unzip tar tar.exe zipinfo powershell.exe wsl.exe; do
  printf '%-14s ' "$b"
  if command -v "$b" >/dev/null 2>&1; then command -v "$b"; else echo '(absent)'; fi
done
echo "--- inside WSL? ---"
grep -qi microsoft /proc/version && echo yes || echo no
echo "--- windows interop path ---"
ls -l /mnt/c/Windows/System32/wsl.exe 2>/dev/null || echo '(no wsl.exe on /mnt/c)'
