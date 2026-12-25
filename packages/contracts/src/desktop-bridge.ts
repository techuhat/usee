import type { PointerTrackDto } from './pointer';
import type {
  ExportFrameContextDto,
  ExportFrameRequestDto,
  ExportJobReferenceDto,
  ExportJobStatusDto,
  ExportQueueViewDto,
  ExportRenderJobReferenceDto,
  QueueExportRequestDto,
  SubmitExportFrameRequestDto,
} from './desktop-export';
import type {
  AssetReference,
  EditProjectRequest,
  ProjectReference,
  ProjectSnapshot,
  ProjectSummary,
  SaveProjectThumbnailRequest,
  Waveform,
  WaveformRequest,
} from './project';
import type {
  ChooseRegionRequest,
  ChosenRegion,
  InterruptedRecording,
  RecordingSources,
  RecordingState,
  RecoveredRecording,
  RegionDrawing,
  SavedScreenshot,
  SessionReference,
  StartRecordingRequest,
} from './recording';
import type { Result } from './result';
import type { RuntimeInfo } from './runtime-info';
import type { AppSettings, UpdateSettingsRequest } from './settings';
import type { PictureAnalysisDto, SavePictureChangesRequest } from './picture-changes';

/** The global name preload exposes the bridge under: `window.desktop`. */
export const DESKTOP_BRIDGE_KEY = 'desktop';

/** The launch argument that hands a window's preload the bridge's `locale`. */
export const LOCALE_ARGUMENT = '--usee-locale=';

/**
 * The renderer's entire authority over the desktop. Each method maps to one
 * allow-listed channel in `desktopInvokeChannels` or `desktopEventChannels`;
 * there is deliberately no generic `invoke`, `send`, `readFile` or
 * `runCommand` (docs/ipc.md).
 */
export interface DesktopBridge {
  /** How this user's Windows writes dates, as a language tag; the page itself knows only Chromium's language. */
  readonly locale: string;

  getRuntimeInfo(): Promise<Result<RuntimeInfo>>;

  listRecordingSources(): Promise<Result<RecordingSources>>;
  getRecordingState(): Promise<Result<RecordingState>>;
  startRecording(request: StartRecordingRequest): Promise<Result<RecordingState>>;
  stopRecording(): Promise<Result<RecordingState>>;
  /** Hold and continue the recording, as the recording bar does (ADR-014). */
  pauseRecording(): Promise<Result<RecordingState>>;
  resumeRecording(): Promise<Result<RecordingState>>;
  /** Saves what is being recorded, as it is now, as a PNG in the screenshots folder. */
  takeRecordingScreenshot(): Promise<Result<SavedScreenshot>>;
  /** Opens the area picker over a display and replies with the area drawn, or null (ADR-009). */
  chooseRecordingRegion(request: ChooseRegionRequest): Promise<Result<ChosenRegion>>;
  /** The area picker page's answer; nothing else calls it. */
  finishRegionChoice(request: RegionDrawing): Promise<Result<null>>;
  /** Returns a function that removes the listener. */
  onRecordingStateChanged(listener: (state: RecordingState) => void): () => void;

  listInterruptedRecordings(): Promise<Result<readonly InterruptedRecording[]>>;
  recoverRecording(request: SessionReference): Promise<Result<RecoveredRecording>>;
  discardRecording(request: SessionReference): Promise<Result<SessionReference>>;

  listProjects(): Promise<Result<readonly ProjectSummary[]>>;
  openProject(request: ProjectReference): Promise<Result<ProjectSnapshot>>;
  /** Moves a recording to the Recycle Bin, where the user can still get it back. */
  recycleProject(request: ProjectReference): Promise<Result<null>>;
  getProject(): Promise<Result<ProjectSnapshot | null>>;
  closeProject(): Promise<Result<null>>;
  editProject(request: EditProjectRequest): Promise<Result<ProjectSnapshot>>;
  undoProjectEdit(): Promise<Result<ProjectSnapshot>>;
  redoProjectEdit(): Promise<Result<ProjectSnapshot>>;
  saveProject(): Promise<Result<ProjectSnapshot>>;
  /** Lets the user pick a picture for the canvas background; null when they do not (ADR-015). */
  chooseBackgroundImage(): Promise<Result<ProjectSnapshot | null>>;
  /** Puts another recording after the end of the open one; null once that is closed (ADR-022). */
  appendRecording(request: ProjectReference): Promise<Result<ProjectSnapshot | null>>;
  getWaveform(request: WaveformRequest): Promise<Result<Waveform | null>>;
  getPointerTrack(request: AssetReference): Promise<Result<PointerTrackDto | null>>;
  getExportQueue(): Promise<Result<ExportQueueViewDto>>;
  queueExport(request: QueueExportRequestDto): Promise<Result<ExportJobStatusDto | null>>;
  cancelExport(request: ExportRenderJobReferenceDto): Promise<Result<null>>;
  getExportFrameContext(request: ExportJobReferenceDto): Promise<Result<ExportFrameContextDto>>;
  submitExportFrame(request: SubmitExportFrameRequestDto): Promise<Result<null>>;
  onExportFrameRequested(listener: (request: ExportFrameRequestDto) => void): () => void;
  onExportQueueChanged(listener: (job: ExportJobStatusDto) => void): () => void;
  /** Returns a function that removes the listener. */
  onProjectChanged(listener: (project: ProjectSnapshot | null) => void): () => void;

  saveProjectThumbnail(request: SaveProjectThumbnailRequest): Promise<Result<null>>;
  getPictureChanges(request: AssetReference): Promise<Result<PictureAnalysisDto | null>>;
  savePictureChanges(request: SavePictureChangesRequest): Promise<Result<null>>;

  getSettings(): Promise<Result<AppSettings>>;
  updateSettings(request: UpdateSettingsRequest): Promise<Result<AppSettings>>;
  showProjectsFolder(): Promise<Result<null>>;
}
