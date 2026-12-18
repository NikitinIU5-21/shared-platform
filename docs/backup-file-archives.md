# File, photo and configuration archives

Use the Linux Node adapter with /proc/self/fd available. Return the sources from the trusted [capture schedule profile resolver](backup-capture-schedules.md). The host supplies stable scope, stream IDs and canonical absolute directories. Keep roots and ancestor directories under trusted administration and use read-only snapshots for point-in-time consistency.

```js
import {createFileArchiveSource} from '@nikitiniu5-21/backup-core/file-archive-source';
const scope = {applicationId:'example',environment:'prod'};
const sources = [
  createFileArchiveSource({...scope,streamId:'1'.repeat(64),rootDir:'/srv/snapshots/photos'}),
  createFileArchiveSource({...scope,streamId:'2'.repeat(64),rootDir:'/srv/snapshots/config',
    kind:'configuration',paths:['app.json','ui/theme.json']})
];
```

Files mode recursively includes all entries including hidden files unless an exact list of relative file paths is supplied. Dedicate this tree to application data. Configuration mode requires named files. Review each selected file for secrets. Exclude key material, credentials, the spool and backup destinations from source trees. Never take paths from tick requests.

The producer encrypts each tar stream including names. Direct open yields plaintext. No intermediate archive is written. Limits default to 1 GiB including headers and padding, 100000 entries including nested directories, and depth 64. Individual files must be smaller than 8 GiB. Overall manifest and lease limits still apply. Symlinks, multiply linked files, special files, device changes, invalid names and observed changes during reading abort capture. Concurrent updates to previously read files can escape detection. Coordinate filesystem and database snapshots separately.

After authenticating the manifest and all referenced chunks, extract each reconstructed stream into its own empty isolated directory using a PAX-aware tar reader. Entries use relative UTF-8 paths, second-resolution modification times and private modes 0600/0700. Reapply required ownership, executable permissions, ACLs and extended attributes separately. CI checks fixture recovery with tar and an in-memory queue. Deployment and production recovery drills remain host responsibilities.
