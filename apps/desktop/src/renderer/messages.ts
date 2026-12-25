/** Safe UI copy keyed by `AppError.userMessageKey` (docs/error-handling.md). */
const MESSAGES: Readonly<Record<string, string>> = {
  'errors.ipc.unavailable': 'The desktop service is not responding. Restart usee.',
  'errors.ipc.invalid-response': 'The desktop service sent an unexpected reply.',
  'errors.ipc.invalid-request': 'That request was not valid.',
  'errors.ipc.untrusted-sender': 'This window is not allowed to use desktop features.',
  'errors.ipc.handler-failed': 'Something went wrong in the desktop service.',

  'errors.capture.session-active': 'A recording is already in progress.',
  'errors.capture.session-not-active': 'Nothing is being recorded.',
  'errors.capture.source-unavailable':
    'That screen or window is no longer available. Choose another one.',
  'errors.capture.source-closed': 'The screen or window being recorded closed.',
  'errors.capture.session-not-found': 'That recording is no longer running.',
  'errors.capture.screenshot-unavailable':
    'Nothing has been recorded to take a screenshot of yet. Try again in a moment.',
  'errors.capture.device-unavailable': 'The graphics device is not available.',
  'errors.capture.out-of-video-memory': 'The graphics card ran out of memory.',
  'errors.audio.device-unavailable':
    'That microphone is not available. Choose another or record without one.',
  'errors.audio.format-unsupported': 'That microphone format is not supported.',
  'errors.audio.device-lost': 'The microphone was disconnected. Recording continues without it.',
  'errors.audio.system-unavailable':
    'usee cannot record what this computer plays. Check that speakers or headphones are connected, or turn off System audio.',
  'errors.encoding.encoder-unavailable': 'No video encoder is available on this computer.',
  'errors.capture.scaler-unavailable': 'This graphics card cannot resize the screen for recording.',
  'errors.capture.scale-failed': 'Resizing the screen for recording failed.',
  'errors.encoding.write-failed': 'The video encoder stopped working.',
  'errors.storage.disk-full': 'The disk is full. Free some space and try again.',
  'errors.storage.access-denied': 'usee cannot write to the recordings folder.',
  'errors.storage.import-failed': 'The recording could not be saved to a project.',
  'errors.storage.segment-corrupt': 'Part of the recording is damaged.',
  'errors.storage.segment-missing': 'Part of the recording is missing.',
  'errors.storage.nothing-to-import': 'There was no usable video to save.',
  'errors.storage.session-not-found': 'That recording no longer exists.',
  'errors.storage.session-directory-failed': 'usee could not prepare a place to record.',
  'errors.storage.settings-invalid': 'That setting is not one usee can use.',
  'errors.storage.settings-write-failed': 'usee could not save your settings. Try again.',
  'errors.storage.folder-open-failed': 'usee could not open the recordings folder.',
  'errors.storage.recycle-failed':
    'Windows could not move this to the Recycle Bin. Close any app that has it open and try again, or delete it in its folder.',
  'errors.storage.screenshot-failed': 'usee could not save the screenshot.',
  'errors.storage.invalid-screenshot': 'usee could not save the screenshot.',
  'errors.storage.screenshot-name-unavailable':
    'usee could not find a free name for the screenshot. Try again.',
  'errors.native.host-unavailable': 'The recording engine could not be started.',
  'errors.native.host-crashed':
    'The recording engine stopped unexpectedly. The recording can be recovered.',
  'errors.native.protocol-violation': 'The recording engine sent an unexpected reply.',

  'errors.project.not-open': 'No project is open.',
  'errors.project.not-found': 'That project no longer exists.',
  'errors.project.in-use':
    'usee is still using this recording. Let its export finish, or cancel it, then try again.',
  'errors.project.outside-projects-folder': 'usee opens projects from its recordings folder only.',
  'errors.project.manifest-invalid': 'This project file is damaged and cannot be opened.',
  'errors.project.version-newer':
    'This project was saved by a newer version of usee. Update the app to open it.',
  'errors.project.migration-failed': 'This project could not be upgraded to the current format.',
  'errors.project.invalid': 'That change could not be saved.',
  'errors.project.clip-not-found': 'That clip is no longer on the timeline.',
  'errors.project.asset-not-found': 'That clip’s media is missing from the project.',
  'errors.project.split-outside-clip':
    'Put the playhead inside a clip, at least one frame from its edges, to split it.',
  'errors.project.effect-not-found': 'That effect is no longer on the timeline.',
  'errors.project.effect-exists': 'That effect is already on the timeline.',
  'errors.project.effect-outside-clip': 'An effect has to cover part of its clip.',
  'errors.project.effect-invalid': 'That effect’s settings are out of range.',
  'errors.project.settings-invalid': 'Those settings are out of range.',
  'errors.project.image-not-found': 'That image is not in this project.',
  'errors.project.image-unreadable': 'usee could not read that file.',
  'errors.project.image-unsupported': 'That file is not a PNG, JPEG or WebP picture.',
  'errors.project.image-too-large':
    'That picture is too large. usee takes files up to 50 MB and 67 megapixels.',
  'errors.project.nothing-to-add': 'There is nothing on that recording’s timeline.',
  'errors.project.generated-zoom-not-found': 'That automatic zoom is no longer there.',
  'errors.project.speed-invalid':
    'A clip can play from a quarter of its speed to four times as fast.',
  'errors.storage.io-failed': 'usee could not read or write the project files.',
  'errors.storage.export-queue-invalid':
    'The saved export queue is damaged and could not be loaded.',
  'errors.storage.export-queue-read-failed': 'usee could not read the saved export queue.',
  'errors.storage.export-queue-too-large': 'The export queue is too large to save.',
  'errors.storage.export-queue-write-failed': 'usee could not save the export queue.',
  'errors.export.interrupted': 'This export stopped when usee closed. Start it again to retry.',
  'errors.export.ffmpeg-runtime-missing':
    'The approved video encoder is not installed in this build.',
  'errors.export.ffmpeg-manifest-untrusted':
    'The video encoder has not been approved for this build.',
  'errors.export.ffmpeg-manifest-invalid': 'The video encoder manifest is invalid.',
  'errors.export.ffmpeg-runtime-unsafe': 'The video encoder failed its security check.',
  'errors.export.ffmpeg-checksum-mismatch': 'The video encoder failed its integrity check.',
  'errors.export.ffmpeg-probe-failed': 'The video encoder could not be started.',
  'errors.export.ffmpeg-probe-timeout': 'The video encoder took too long to start.',
  'errors.export.ffmpeg-probe-output-too-large': 'The video encoder returned an invalid response.',
  'errors.export.ffmpeg-runtime-incomplete':
    'The video encoder is missing parts that export needs.',
  'errors.export.ffmpeg-runtime-unavailable': 'Export is unavailable in this build.',
  'errors.export.encoder-unavailable': 'This computer has no approved H.264 and AAC encoders.',
  'errors.export.preset-unsupported': 'That export quality is not supported.',
  'errors.export.empty-timeline': 'Add a video clip before exporting.',
  'errors.export.asset-missing': 'A clip’s media is missing from the project.',
  'errors.export.asset-range-invalid': 'A clip points outside its source video.',
  'errors.export.background-image-missing':
    'The background image is missing from the project. Choose another one.',
  'errors.export.destination-check-failed': 'usee could not check that destination.',
  'errors.export.destination-invalid': 'Choose an absolute file path for the export.',
  'errors.export.source-media-missing': 'A clip’s media is missing from the project.',
  'errors.export.plan-too-complex': 'This project is too large to export in one job.',
  'errors.export.workspace-failed': 'usee could not prepare the export workspace.',
  'errors.export.render-failed': 'A video frame could not be rendered. Try again.',
  'errors.export.renderer-timeout': 'The video renderer stopped responding. Try again.',
  'errors.export.frame-invalid': 'The rendered frames did not pass validation.',
  'errors.export.ffmpeg-process-failed': 'The video encoder stopped. Try again.',
  'errors.export.validation-failed': 'The finished video did not pass validation.',
  'errors.export.canceled': 'The export was canceled.',
  'errors.export.job-not-found': 'That export is no longer available.',
  'errors.export.artifact-invalid': 'The finished export failed its integrity check. Try again.',
  'errors.export.destination-exists': 'A file with that name already exists. Choose another name.',
  'errors.export.persistence-failed': 'usee could not save the export job before starting it.',
  'errors.export.publish-failed': 'usee could not save the finished export to that location.',
  'errors.export.persisted-job-invalid': 'A saved export job is invalid and could not be resumed.',
};

export function messageFor(userMessageKey: string): string {
  return MESSAGES[userMessageKey] ?? 'Something went wrong.';
}
