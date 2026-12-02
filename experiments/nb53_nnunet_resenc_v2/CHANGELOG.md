# Changelog: verified checkpoint revision

- Save after every completed epoch and use local scratch before verified, atomic persistent publication.
- Verify full ZIP CRCs, required serialized state, optimizer/scaler presence, epoch accounting and SHA-256 copies; retain and explicitly recover the previous verified checkpoint.
- Apply the same protections to milestone files and retain only latest, previous and prespecified milestones.
- Require an approximately 800 MiB real persistent-storage test and a real-GPU signal-stop/resume smoke test before extended training.
- Use a new persistent output directory, preserve the failed original run, and reuse verified frozen planning artifacts and valid scratch preprocessing where available.
- Default to epoch 15 with native-grid evaluations at epochs 5, 10 and 15; retain the original milestones and full 1,000-epoch schedule. Add a configurable timezone-aware graceful deadline.
- Keep the original research model, data assignments, optimizer, schedule and validation procedure unchanged.
