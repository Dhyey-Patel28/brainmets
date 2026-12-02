# NB53 ResEnc M: verified checkpoint revision

**Discontinued.** Persistent storage and checkpoint reliability limitations prevented a trustworthy experiment. The following procedures describe the historical package. No NB53 score is part of the study results.

This revision changes checkpoint reliability, not the scientific method. It uses the existing Python/nnU-Net environment; **do not reinstall PyTorch, torchvision or CUDA**. All validation remains exploratory. Do not access held-out test MRI or run the locked test evaluation.

## Transfer and run

1. Shut down the old NB53 kernel and any old NB53 worker; do not run two kernels on the same scratch or output. Upload `nb53_nnunet_resenc_v2.zip` and extract it into a **new** directory:

   ```bash
   mkdir -p ~/nb53_nnunet_resenc_v2
   unzip nb53_nnunet_resenc_v2.zip -d ~/nb53_nnunet_resenc_v2
   ```

2. Open `53_nnunet_resenc_training.ipynb` there and select your **existing working NB53 GPU kernel**. Do not run the setup/install script again. Default input paths are `/home/jovyan/Project` and the university dataset; new outputs use `/home/jovyan/nb53_resenc_run_v2` and `/tmp/brainmets_nb53_resenc_v2`. The previous run remains untouched.
3. With both switches `False`, use Restart Kernel and Run All to inspect readiness. The verified training-only planning artifacts are copied from `/home/jovyan/nb53_resenc_run/frozen_plan` after hash and patient checks, if available. Override `NB53_FROZEN_PLAN_SOURCE` if the old run is elsewhere. Existing old scratch preprocessing can be reused read-only from `/tmp/brainmets_nb53_resenc` if plan hashes, ZIP CRCs and per-case metadata pass; `NB53_PREVIOUS_SCRATCH` overrides it. Otherwise the affected scratch data are rebuilt. Do not remove the old scratch while the v2 run uses its read-only links.
4. Set `RUN_REQUIRED_TESTS = True` and keep `ENABLE_TRAINING = False`, then Restart Kernel and Run All. This prepares data, runs fault-injection tests, serializes and verifies an **approximately 800 MiB** synthetic checkpoint using the actual v2 persistent filesystem, then runs two isolated short real-GPU smoke epochs. Each smoke epoch has two optimizer steps and one internal validation step; SIGTERM is sent at each boundary. The second process verifies restored model, optimizer, scaler and epoch before continuing. These are disposable smoke models, not scientific results. Failures stop the workflow; inspect the logs and do not start the long run.
5. After all required checks pass, set `RUN_REQUIRED_TESTS = False` and `ENABLE_TRAINING = True`, then Restart Kernel and Run All. The stored receipt must match this run's source hashes, environment, frozen plan, split and storage paths. `STOP_AFTER` defaults to 15, with native-grid evaluation at epochs 5, 10 and 15. The first v2 training run starts from fresh initialization: **the corrupted old temporary checkpoint is not a valid resume point**. Its reported pseudo Dice 0.8510 is an internal patch metric from the failed old run, not a restored v2 result or native-grid validation metric. The 1,000-epoch learning-rate schedule remains unchanged; original milestones 25, 100, 250, 500, 750 and 1,000 remain available. Change `STOP_AFTER` to a later milestone for future extensions.

For the session ending at **3 PM Eastern on November 30, 2026**, `DEADLINE` defaults to `2026-11-30T14:30:00-05:00` (2:30 PM Eastern). At the deadline the worker requests a stop after its current epoch and checkpoint. This 30-minute buffer is not a guarantee: an epoch, checkpoint or native evaluation may exceed it. Update the timezone-aware deadline for later sessions, or set it to an empty string to disable it. An evaluation already running is not forcibly interrupted. For a manual stop, find the actual worker and send SIGTERM to its PID:

```bash
ps -u "$USER" -o pid,args | grep '[t]rain_worker.py train'
kill -TERM <worker_pid>
```

Use the PID displayed for the v2 training worker; wait for the checkpoint publication and stop messages. Do not close the server or kernel while the checkpoint is still being verified and published.

## Checkpoint behavior

Every completed epoch is serialized to a unique local scratch file, flushed and synchronized, checked for ZIP CRC errors, deserialized, and checked for model, optimizer, scaler, epoch, logger and trainer metadata. The verified file is copied to a unique persistent staging file, synchronized and compared by SHA-256. The old valid latest is separately verified and staged; the existing previous backup remains intact until the new latest has been atomically published. Then the old latest becomes `checkpoint_previous.pth`. Staging the previous uses a hard link when supported and falls back to a verified copy. Milestones use the same scratch, verification, SHA-256 and atomic staging protections. Checkpoint progress and elapsed time are printed immediately.

The run retains only the latest and previous resumable checkpoints plus the nine prespecified milestone files. Temporary staging files from a crash are removed on the next exclusive run after the process lock is acquired. Additional disk headroom is required for the old and new checkpoints, persistent staging and retained milestone files. If latest is corrupt, the program visibly reports the error and restores the verified previous checkpoint; if both are invalid or no checkpoint exists after training started, it stops rather than restarting from epoch zero. A corrupted milestone causes a stop and requires investigation. Do not manually load an untrusted checkpoint: PyTorch checkpoint deserialization can execute code.

SIGTERM and SIGINT request a stop at the next epoch boundary. A completed epoch is saved only once even when stopping. A hard kill before the epoch is published can repeat that epoch; recovery from a corrupt latest can repeat later work after the previous verified epoch. The 2.4.1 checkpoint does not capture all worker RNG state, so resumed training is not guaranteed bitwise identical. A server kill can still interrupt work; this revision does not promise uninterrupted execution. Frequent validation and full ZIP verification increase I/O and epoch wall time.

## Verification and scientific protocol

Local CPU tests cover serialization, deserialization, optimizer/scaler restoration, ZIP corruption, interrupted copy, failed publication, previous-checkpoint recovery, epoch progression, milestones and simulated SIGTERM. The **800 MiB test on JupyterHub NFS and real-GPU stop/resume test have not been run locally** and are mandatory before extended training. If either fails, the training gate remains closed.

The model, patch and batch sizes, four modalities, augmentation, loss, SGD optimizer, polynomial learning-rate horizon, original split and native-grid validation protocol remain unchanged. The pinned `nnunetv2==2.4.1` scheduler compatibility adapter retains `0.01 * (1 - epoch/1000)**0.9`; no package installation is performed. The source-hash and environment safeguards require a new run directory after any code or environment change.

The existing Notebook 52 results remain: parent validation Dice 0.606391, 14/75 small regions; control 0.598963, 12/75; component-aware 0.596915, 15/75. The previous approximate 0.6443 refinement remains an exploratory validation comparison. No independent improvement is claimed.
