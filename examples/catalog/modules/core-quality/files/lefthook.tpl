pre-commit:
  parallel: true
  commands:
    format:
      glob: '*.{js,ts,jsx,tsx,json,css}'
      run: {{packageManager}} exec biome check --write --no-errors-on-unmatched {staged_files}
      stage_fixed: true
    secrets:
      run: gitleaks git --staged --redact --no-banner

pre-push:
  commands:
    typecheck:
      run: {{packageManager}} run typecheck
    test:
      run: {{packageManager}} run test
