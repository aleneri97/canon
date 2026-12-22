pre-commit:
  parallel: true
  commands:
    format:
      glob: '*.{js,ts,jsx,tsx,json,css}'
      run: {{packageManager}} exec biome check --write --no-errors-on-unmatched {staged_files}
      stage_fixed: true
    secrets:
      # A machine without the gitleaks binary can still commit: the hook warns and lets the commit through.
      run: >-
        if command -v gitleaks >/dev/null 2>&1; then
          gitleaks git --staged --redact --no-banner;
        else
          echo "gitleaks is not installed, so this commit was not scanned for secrets. Install it from https://github.com/gitleaks/gitleaks#installing" >&2;
        fi

pre-push:
  commands:
    typecheck:
      run: {{packageManager}} run typecheck
    test:
      run: {{packageManager}} run test
