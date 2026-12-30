/** エディタ内の VOICEVOX 連携・手動音声合成・クレジット広告連結・クレジット編集状態管理 */
import { AudioPlayerService } from "../core/audioPlayer.ts";
import { appendAudiosToGroupInPreset } from "../core/editorAudioCatalog.ts";
import { resolveSingleRegisteredDirection } from "../core/editorRouteModel.ts";
import type { MediaRegisterDeps } from "../core/editorSlideBounds.ts";
import { registerAudioFileWithOptions } from "../core/editorSlideBounds.ts";
import type {
  DirectionId,
  MasterStop,
  StopExceptionStep,
} from "../core/types.ts";
import {
  buildVoicevoxStyleOptions,
  checkVoicevoxEngine,
  createVoicevoxAssetCredit,
  findVoicevoxSpeakerByStyleId,
  loadVoicevoxPreferences,
  normalizeVoicevoxPort,
  parseManualAssetCredit,
  saveVoicevoxPreferences,
  syncPresetVoiceCredits,
  synthesizeVoicevoxWav,
} from "../core/voicevox.ts";
import type {
  VoicevoxEngineStatus,
  VoicevoxPreferences,
  VoicevoxSpeaker,
  VoicevoxStyle,
} from "../core/voicevox.ts";
import {
  fetchAndCachePublicAccentDict,
  getLoadedPublicAccentDict,
  loadCachedPublicAccentDict,
  PUBLIC_ACCENT_DICT_CREDIT,
} from "../core/voicevoxAccentDict.ts";
import type { AccentDictStatus } from "../core/voicevoxAccentDict.ts";
import type { StopPronunciationHint } from "../core/voicevoxProsody.ts";
import {
  applySynthesizedStopAnnouncement,
  buildCreditAdOriginalName,
  expandCreditAdTemplate,
  expandStopAnnouncementTemplate,
  findAnyCreditAdHashId,
  findExistingCreditAdHashId,
  removeOrphanedReplacedVoicevoxAssets,
  resolveCreditAdStopIndices,
  shouldSynthesizeStopByPolicy,
} from "../core/voicevoxSynthesis.ts";

/** 一括生成の対象方向指定 */
export type VoicevoxBatchDirection = "both" | DirectionId;

/** 一括生成時の進捗情報 */
export interface VoicevoxBatchProgress {
  /** 現在処理中の件数（1 始まり） */
  current: number;
  /** 総処理件数 */
  total: number;
  /** 現在処理中の表示ラベル */
  label: string;
}

function sanitizeFileSegment(raw: string): string {
  const cleaned = raw.trim().replace(/[/\\:*?"<>|\s]+/g, "_");
  return Array.from(cleaned).slice(0, 48).join("") || "voice";
}

function wavBytesToFile(wavBytes: Uint8Array, fileName: string): File {
  const copy = new Uint8Array(wavBytes.byteLength);
  copy.set(wavBytes);
  return new File([copy.buffer], fileName, { type: "audio/wav" });
}

/** エディタでの VOICEVOX 接続・手動セリフ合成・クレジット広告自動生成・一括合成を管理する状態クラス */
export class EditorVoicevoxState {
  private readonly deps: MediaRegisterDeps;
  private readonly previewAudio: AudioPlayerService;
  private readonly ownsPreviewAudio: boolean;
  private previewTempUrl: string | null = null;
  private cancelBatchRequested = false;

  /** 利用者の永続化 VOICEVOX 設定 */
  prefs = $state<VoicevoxPreferences>(loadVoicevoxPreferences());

  /** エンジン検出状態 */
  status = $state<VoicevoxEngineStatus>({
    available: false,
    port: loadVoicevoxPreferences().port,
    version: null,
    speakers: [],
    error: null,
  });

  /** 接続確認実行中フラグ */
  isChecking = $state(false);

  /** 単発・手動合成実行中フラグ */
  isSynthesizing = $state(false);

  /** 一括生成の進捗状態（非実行時は null） */
  batchProgress = $state<VoicevoxBatchProgress | null>(null);

  /** 一括生成の対象方向 */
  batchDirection = $state<VoicevoxBatchDirection>("both");

  /** 手動セリフ合成のテキスト入力欄 */
  manualText = $state("");

  /** 手動セリフ合成の表示名入力欄（任意） */
  manualName = $state("");

  /** 手動セリフ合成の割当先キー */
  manualAssignTarget = $state("library");

  /** 公開ピッチアクセント辞書の取得・キャッシュ状態 */
  accentDictStatus = $state<AccentDictStatus>({
    state: "idle",
    entryCount: 0,
    updatedAt: null,
    fromCache: false,
    error: null,
  });

  /** 公開アクセント辞書のライセンス・出典表記 */
  readonly accentDictCredit = PUBLIC_ACCENT_DICT_CREDIT;

  /** 話者・スタイル選択肢一覧 */
  readonly styleOptions: { value: string; label: string }[];

  /** 現在選択中の話者・スタイル情報 */
  readonly selectedSpeakerInfo: {
    speaker: VoicevoxSpeaker;
    style: VoicevoxStyle;
  } | null;

  /** プリセット内に既存のクレジット広告音声があるかどうか */
  readonly hasCreditAdAsset: boolean;

  constructor(deps: MediaRegisterDeps, sharedAudio?: AudioPlayerService) {
    this.deps = deps;
    this.previewAudio = sharedAudio ?? new AudioPlayerService();
    this.ownsPreviewAudio = !sharedAudio;
    this.styleOptions = $derived(
      buildVoicevoxStyleOptions(this.status.speakers),
    );
    this.selectedSpeakerInfo = $derived(
      findVoicevoxSpeakerByStyleId(
        this.status.speakers,
        this.prefs.selectedStyleId,
      ),
    );
    this.hasCreditAdAsset = $derived(
      Boolean(findAnyCreditAdHashId(this.deps.getPreset())),
    );
    void this.restoreCachedAccentDict();
  }

  /** 破棄時に一括合成を停止し、一時 Object URL と試聴プレイヤーを解放する */
  dispose(): void {
    this.cancelBatchRequested = true;
    this.previewAudio.stop();
    this.revokePreviewTempUrl();
    if (this.ownsPreviewAudio) {
      this.previewAudio.dispose();
    }
  }

  /** 現在の設定を localStorage へ保存する */
  savePrefs(): void {
    this.prefs.port = normalizeVoicevoxPort(this.prefs.port);
    saveVoicevoxPreferences($state.snapshot(this.prefs));
  }

  /** 話速・音高・抑揚・音量を標準値へ戻す */
  resetVoiceParams(): void {
    this.prefs.speedScale = 1.0;
    this.prefs.pitchScale = 0.0;
    this.prefs.intonationScale = 1.0;
    this.prefs.volumeScale = 1.0;
    this.savePrefs();
  }

  /** 選択スタイル ID を文字列から更新する */
  setSelectedStyleId(rawValue: string): void {
    const parsed = Number(rawValue);
    this.prefs.selectedStyleId =
      Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
    this.savePrefs();
  }

  /** VOICEVOX Engine の稼働状態と話者一覧を再取得する */
  async refreshEngine(notify: boolean = true): Promise<void> {
    if (this.isChecking) return;
    this.prefs.port = normalizeVoicevoxPort(this.prefs.port);
    this.savePrefs();
    this.isChecking = true;
    try {
      const next = await checkVoicevoxEngine(this.prefs.port);
      this.status = next;
      if (next.available) {
        const currentMatch = findVoicevoxSpeakerByStyleId(
          next.speakers,
          this.prefs.selectedStyleId,
        );
        if (!currentMatch && next.speakers[0]?.styles[0]) {
          this.prefs.selectedStyleId = next.speakers[0].styles[0].id;
          this.savePrefs();
        }
        if (
          this.prefs.naturalIntonation &&
          this.accentDictStatus.state === "idle"
        ) {
          void this.refreshPublicAccentDict(false, false);
        }
        if (notify) {
          this.deps.onNotice?.(
            `VOICEVOX Engine ${next.version ?? ""} に接続しました（${next.speakers.length} 話者）`,
          );
        }
      } else if (notify) {
        this.deps.onNotice?.(
          next.error ||
            `ポート ${this.prefs.port} で VOICEVOX Engine が見つかりませんでした`,
        );
      }
    } finally {
      this.isChecking = false;
    }
  }

  /** テキストを未登録のまま試聴再生する */
  async previewText(rawText: string): Promise<void> {
    const text = rawText.trim();
    if (!text) {
      this.deps.onNotice?.("試聴するテキストを入力してください");
      return;
    }
    const speakerInfo = this.requireSpeakerOrNotify();
    if (!speakerInfo) return;
    this.isSynthesizing = true;
    try {
      const wavBytes = await this.synthesizeWavBytes(
        speakerInfo.style.id,
        text,
      );
      if (this.deps.isDisposed?.()) return;
      this.revokePreviewTempUrl();
      const copy = new Uint8Array(wavBytes.byteLength);
      copy.set(wavBytes);
      const url = URL.createObjectURL(
        new Blob([copy.buffer], { type: "audio/wav" }),
      );
      this.previewTempUrl = url;
      this.previewAudio.playUrls([url]);
    } catch (err) {
      this.deps.onNotice?.(
        `VOICEVOX 試聴合成に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.isSynthesizing = false;
    }
  }

  /** 任意テキストを合成・48kHz Opus 変換してプリセット音声一覧へ登録する */
  async synthesizeAndRegister(params: {
    text: string;
    fileName: string;
    existingHashId?: string;
    speakerInfo?: { speaker: VoicevoxSpeaker; style: VoicevoxStyle };
  }): Promise<string | null> {
    const speakerInfo = params.speakerInfo ?? this.requireSpeakerOrNotify();
    if (!speakerInfo) return null;
    const wavBytes = await this.synthesizeWavBytes(
      speakerInfo.style.id,
      params.text,
    );
    if (this.deps.isDisposed?.()) return null;
    const file = wavBytesToFile(wavBytes, params.fileName);
    const credit = createVoicevoxAssetCredit(speakerInfo.speaker.name);
    const hashId = await registerAudioFileWithOptions(this.deps, file, {
      existingHashId: params.existingHashId,
      credit,
    });
    if (hashId) {
      syncPresetVoiceCredits(this.deps.getPreset());
    }
    return hashId;
  }

  /** 現在話者のクレジット広告放送音声を生成（同一話者なら差し替え更新）し ID を返す */
  async ensureCreditAdAudio(speakerInfo?: {
    speaker: VoicevoxSpeaker;
    style: VoicevoxStyle;
  }): Promise<string | null> {
    const resolved = speakerInfo ?? this.requireSpeakerOrNotify();
    if (!resolved) return null;
    const preset = this.deps.getPreset();
    const routeName = preset.meta.routeName.trim() || preset.meta.name.trim();
    const text = expandCreditAdTemplate(this.prefs.creditAdTemplate, {
      speakerName: resolved.speaker.name,
      routeName,
    });
    if (!text) {
      this.deps.onNotice?.("クレジット広告放送のセリフを入力してください");
      return null;
    }
    const existingId = findExistingCreditAdHashId(
      preset,
      resolved.speaker.name,
    );
    return this.synthesizeAndRegister({
      text,
      fileName: buildCreditAdOriginalName(resolved.speaker.name),
      existingHashId: existingId,
      speakerInfo: resolved,
    });
  }

  /** クレジット広告放送音声のみを生成して音声一覧へ登録・更新する */
  async synthesizeCreditAdOnly(): Promise<void> {
    if (this.isSynthesizing || this.batchProgress) return;
    this.isSynthesizing = true;
    try {
      const hashId = await this.ensureCreditAdAudio();
      if (hashId) {
        this.deps.onNotice?.(
          "クレジット広告放送音声を生成し、クレジット表記を同期しました",
        );
      }
    } catch (err) {
      this.deps.onNotice?.(
        `クレジット広告音声の生成に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.isSynthesizing = false;
    }
  }

  /** 手動セリフ入力フォームから合成し、指定割当先へ登録する */
  async synthesizeManual(): Promise<void> {
    if (this.isSynthesizing || this.batchProgress) return;
    const text = this.manualText.trim();
    if (!text) {
      this.deps.onNotice?.("読み上げるセリフを入力してください");
      return;
    }
    const speakerInfo = this.requireSpeakerOrNotify();
    if (!speakerInfo) return;

    this.isSynthesizing = true;
    try {
      const baseName = this.manualName.trim() || `手動_${text.slice(0, 16)}`;
      const fileName = `${sanitizeFileSegment(baseName)}.opus`;
      const hashId = await this.synthesizeAndRegister({
        text,
        fileName,
        speakerInfo,
      });
      if (!hashId) return;
      this.assignManualTarget(hashId);
      syncPresetVoiceCredits(this.deps.getPreset());
      this.deps.onNotice?.(
        `「${fileName}」を合成登録し、VOICEVOX:${speakerInfo.speaker.name} のクレジットを付与しました`,
      );
    } catch (err) {
      this.deps.onNotice?.(
        `手動音声合成に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.isSynthesizing = false;
    }
  }

  /** 単一停留所の案内音声を 1 クリックで合成し割当てる */
  async synthesizeStop(
    direction: DirectionId,
    stop: MasterStop,
  ): Promise<void> {
    if (this.isSynthesizing || this.batchProgress) return;
    const speakerInfo = this.requireSpeakerOrNotify();
    if (!speakerInfo) return;
    const preset = this.deps.getPreset();
    const stops = preset.directions[direction]?.stops ?? [];
    const idx = stops.findIndex((s) => s.id === stop.id);
    const isTerminal = stops.length > 1 && idx === stops.length - 1;
    const template = isTerminal
      ? this.prefs.terminalTemplate
      : this.prefs.announceTemplate;
    const destinationName = stops[stops.length - 1]?.name ?? stop.name;
    const routeName = preset.meta.routeName.trim() || preset.meta.name.trim();
    const text = expandStopAnnouncementTemplate(template, {
      stop,
      destinationName,
      routeName,
    });
    if (!text) {
      this.deps.onNotice?.("停留所名または読み上げるセリフを入力してください");
      return;
    }

    this.isSynthesizing = true;
    try {
      const creditAdHashId = await this.resolveCreditAdIdForStop(
        preset,
        direction,
        idx,
        speakerInfo,
      );
      const fileName = `案内_${sanitizeFileSegment(preset.directions[direction].label)}_${sanitizeFileSegment(stop.name)}.opus`;
      const hashId = await this.synthesizeAndRegister({
        text,
        fileName,
        speakerInfo,
      });
      if (!hashId) return;
      const candidateIds = applySynthesizedStopAnnouncement({
        preset,
        stop,
        announceHashId: hashId,
        creditAdHashId,
        linkCreditAd: Boolean(creditAdHashId),
      });
      this.pruneReplacedVoicevox(candidateIds);
      syncPresetVoiceCredits(preset);
      this.deps.onNotice?.(
        `「${stop.name}」の案内音声を合成して割り当てました`,
      );
    } catch (err) {
      this.deps.onNotice?.(
        `「${stop.name}」の音声合成に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.isSynthesizing = false;
    }
  }

  private async resolveCreditAdIdForStop(
    preset: ReturnType<MediaRegisterDeps["getPreset"]>,
    direction: DirectionId,
    stopIdx: number,
    speakerInfo: { speaker: VoicevoxSpeaker; style: VoicevoxStyle },
  ): Promise<string | undefined> {
    if (stopIdx < 0 || !this.prefs.enableCreditAd) return undefined;
    const adIndices = resolveCreditAdStopIndices(
      preset,
      direction,
      this.prefs.creditAdPlacement,
    );
    if (!adIndices.has(stopIdx)) return undefined;
    return (
      findExistingCreditAdHashId(preset, speakerInfo.speaker.name) ??
      (await this.ensureCreditAdAudio(speakerInfo)) ??
      undefined
    );
  }

  /** 始発前・直後追加ステップのラベルから音声を 1 クリック合成して割当てる */
  async synthesizeExceptionStep(step: StopExceptionStep): Promise<void> {
    if (this.isSynthesizing || this.batchProgress) return;
    const text = step.label.trim();
    if (!text) {
      this.deps.onNotice?.("ステップ名を入力してから合成してください");
      return;
    }
    const speakerInfo = this.requireSpeakerOrNotify();
    if (!speakerInfo) return;
    this.isSynthesizing = true;
    try {
      const fileName = `特別放送_${sanitizeFileSegment(text)}.opus`;
      const hashId = await this.synthesizeAndRegister({
        text,
        fileName,
        speakerInfo,
      });
      if (!hashId) return;
      step.playAudioId = hashId;
      syncPresetVoiceCredits(this.deps.getPreset());
      this.deps.onNotice?.(`「${text}」の音声を合成して割り当てました`);
    } catch (err) {
      this.deps.onNotice?.(
        `特別放送の音声合成に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.isSynthesizing = false;
    }
  }

  /** 指定した連続再生グループの末尾へクレジット広告放送音声を追加する */
  async appendCreditAdToGroup(groupNo: string): Promise<void> {
    const preset = this.deps.getPreset();
    if (!preset.audioGroups[groupNo]) return;
    const speakerInfo = this.selectedSpeakerInfo;
    let creditAdId = speakerInfo
      ? findExistingCreditAdHashId(preset, speakerInfo.speaker.name)
      : findAnyCreditAdHashId(preset);

    if (!creditAdId) {
      if (!this.status.available || !speakerInfo) {
        this.deps.onNotice?.(
          "クレジット広告音声がまだありません。VOICEVOX 接続後に生成してください",
        );
        return;
      }
      if (this.isSynthesizing || this.batchProgress) return;
      this.isSynthesizing = true;
      try {
        creditAdId = (await this.ensureCreditAdAudio(speakerInfo)) ?? undefined;
      } catch (err) {
        this.deps.onNotice?.(
          `クレジット広告音声の生成に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      } finally {
        this.isSynthesizing = false;
      }
    }

    if (!creditAdId) return;
    appendAudiosToGroupInPreset(preset, groupNo, [creditAdId]);
    syncPresetVoiceCredits(preset);
    this.deps.onNotice?.(
      `グループ #${groupNo} 末尾へクレジット広告音声を追加しました`,
    );
  }

  /** 実行中の一括生成を安全に中断する */
  cancelBatch(): void {
    this.cancelBatchRequested = true;
  }

  /** 対象方向の停留所案内音声（およびクレジット広告放送の自動連結）を一括生成する */
  async runBatchSynthesis(): Promise<void> {
    if (this.isSynthesizing || this.batchProgress) return;
    const speakerInfo = this.requireSpeakerOrNotify();
    if (!speakerInfo) return;
    this.savePrefs();

    const preset = this.deps.getPreset();
    const jobs = this.collectBatchJobs(preset);
    const needCreditAdAsset =
      this.prefs.enableCreditAd &&
      (this.prefs.creditAdPlacement === "asset_only" ||
        jobs.some((job) => job.linkCreditAd));
    const total = jobs.length + (needCreditAdAsset ? 1 : 0);
    if (total === 0) {
      this.deps.onNotice?.(
        "生成対象の停留所がありません（手動設定の保護中または停留所未登録）",
      );
      return;
    }

    this.cancelBatchRequested = false;
    const replacedCandidates = new Set<string>();
    let step = 0;
    let synthesizedStops = 0;
    let creditAdHashId: string | undefined;

    try {
      if (needCreditAdAsset) {
        step += 1;
        this.batchProgress = {
          current: step,
          total,
          label: `クレジット広告 (${speakerInfo.speaker.name})`,
        };
        creditAdHashId =
          (await this.ensureCreditAdAudio(speakerInfo)) ?? undefined;
      }

      for (const job of jobs) {
        if (this.cancelBatchRequested || this.deps.isDisposed?.()) break;
        step += 1;
        this.batchProgress = {
          current: step,
          total,
          label: `${preset.directions[job.direction].label}: ${job.stop.name}`,
        };
        const oldIds = await this.executeBatchJob({
          preset,
          job,
          speakerInfo,
          creditAdHashId,
        });
        if (oldIds) {
          for (const id of oldIds) replacedCandidates.add(id);
          synthesizedStops += 1;
        }
      }

      this.finalizeBatchResult(
        preset,
        replacedCandidates,
        synthesizedStops,
        Boolean(creditAdHashId),
      );
    } catch (err) {
      this.pruneReplacedVoicevox(replacedCandidates);
      syncPresetVoiceCredits(preset);
      this.deps.onNotice?.(
        `VOICEVOX 一括生成が中断されました: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.batchProgress = null;
      this.cancelBatchRequested = false;
    }
  }

  private collectBatchJobs(preset: ReturnType<MediaRegisterDeps["getPreset"]>) {
    const singleDir = resolveSingleRegisteredDirection(preset);
    let targetDirs: DirectionId[] = ["outbound", "inbound"];
    if (singleDir !== null) {
      targetDirs = [singleDir];
    } else if (this.batchDirection !== "both") {
      targetDirs = [this.batchDirection];
    }
    const jobs: {
      direction: DirectionId;
      stopIndex: number;
      stop: MasterStop;
      isTerminal: boolean;
      linkCreditAd: boolean;
      destinationName: string;
    }[] = [];

    for (const dir of targetDirs) {
      const stops = preset.directions[dir]?.stops ?? [];
      const adIndices = this.prefs.enableCreditAd
        ? resolveCreditAdStopIndices(preset, dir, this.prefs.creditAdPlacement)
        : new Set<number>();
      const destinationName = stops[stops.length - 1]?.name ?? "";
      stops.forEach((stop, stopIndex) => {
        if (
          !shouldSynthesizeStopByPolicy(
            preset,
            stop,
            this.prefs.overwritePolicy,
          )
        ) {
          return;
        }
        jobs.push({
          direction: dir,
          stopIndex,
          stop,
          isTerminal: stops.length > 1 && stopIndex === stops.length - 1,
          linkCreditAd: adIndices.has(stopIndex),
          destinationName,
        });
      });
    }
    return jobs;
  }

  private async executeBatchJob(params: {
    preset: ReturnType<MediaRegisterDeps["getPreset"]>;
    job: {
      direction: DirectionId;
      stopIndex: number;
      stop: MasterStop;
      isTerminal: boolean;
      linkCreditAd: boolean;
      destinationName: string;
    };
    speakerInfo: { speaker: VoicevoxSpeaker; style: VoicevoxStyle };
    creditAdHashId?: string;
  }): Promise<string[] | null> {
    const { preset, job, speakerInfo, creditAdHashId } = params;
    const routeName = preset.meta.routeName.trim() || preset.meta.name.trim();
    const template = job.isTerminal
      ? this.prefs.terminalTemplate
      : this.prefs.announceTemplate;
    const text = expandStopAnnouncementTemplate(template, {
      stop: job.stop,
      destinationName: job.destinationName,
      routeName,
    });
    if (!text) return null;
    const dirLabel = sanitizeFileSegment(
      preset.directions[job.direction].label,
    );
    const fileName = `案内_${dirLabel}_${job.stopIndex + 1}_${sanitizeFileSegment(job.stop.name)}.opus`;
    const hashId = await this.synthesizeAndRegister({
      text,
      fileName,
      speakerInfo,
    });
    if (!hashId) return null;
    return applySynthesizedStopAnnouncement({
      preset,
      stop: job.stop,
      announceHashId: hashId,
      creditAdHashId,
      linkCreditAd: job.linkCreditAd,
    });
  }

  private finalizeBatchResult(
    preset: ReturnType<MediaRegisterDeps["getPreset"]>,
    replacedCandidates: Set<string>,
    synthesizedStops: number,
    hasCreditAd: boolean,
  ): void {
    this.pruneReplacedVoicevox(replacedCandidates);
    syncPresetVoiceCredits(preset);
    const statusSuffix = this.cancelBatchRequested ? "（途中で中断）" : "";
    const adSuffix = hasCreditAd ? "・クレジット広告準備済み" : "";
    this.deps.onNotice?.(
      `VOICEVOX 一括生成が完了しました: ${synthesizedStops} 件の停留所を更新${adSuffix}${statusSuffix}`,
    );
  }

  /** 音声アセットのクレジット表記を手動設定・更新・削除する */
  setAssetCreditLabel(hashId: string, rawLabel: string): void {
    const preset = this.deps.getPreset();
    const asset = preset.audios[hashId];
    if (!asset) return;
    const credit = parseManualAssetCredit(rawLabel);
    if (credit) {
      asset.credit = credit;
    } else {
      delete asset.credit;
    }
    syncPresetVoiceCredits(preset);
  }

  /** プリセット全体のクレジット表記（`meta.credits`）を手動追加する */
  addPresetCredit(rawLabel: string, rawRole?: string, rawUrl?: string): void {
    const label = rawLabel.trim();
    if (!label) return;
    const preset = this.deps.getPreset();
    const role = rawRole?.trim() || undefined;
    const trimmedUrl = rawUrl?.trim() ?? "";
    const url = /^https?:\/\//i.test(trimmedUrl) ? trimmedUrl : undefined;
    const next = [...(preset.meta.credits ?? [])];
    next.push({
      label,
      ...(role ? { role } : {}),
      ...(url ? { url } : {}),
    });
    preset.meta.credits = next;
  }

  /** プリセット全体のクレジット表記（`meta.credits`）を指定位置で削除する */
  removePresetCreditAt(idx: number): void {
    const preset = this.deps.getPreset();
    const list = preset.meta.credits;
    if (!list || idx < 0 || idx >= list.length) return;
    const next = list.filter((_, i) => i !== idx);
    if (next.length > 0) {
      preset.meta.credits = next;
    } else {
      delete preset.meta.credits;
    }
  }

  private requireSpeakerOrNotify(): {
    speaker: VoicevoxSpeaker;
    style: VoicevoxStyle;
  } | null {
    if (!this.status.available) {
      this.deps.onNotice?.(
        "VOICEVOX Engine に接続されていません。「再検出」を実行してください",
      );
      return null;
    }
    const found = findVoicevoxSpeakerByStyleId(
      this.status.speakers,
      this.prefs.selectedStyleId,
    );
    if (!found) {
      this.deps.onNotice?.("VOICEVOX の話者・スタイルを選択してください");
      return null;
    }
    return found;
  }

  /** 公開ピッチアクセント辞書を取得（または再取得）して IndexedDB へキャッシュする */
  async refreshPublicAccentDict(
    forceNetwork: boolean = false,
    notify: boolean = true,
  ): Promise<void> {
    if (this.accentDictStatus.state === "loading") return;
    this.accentDictStatus = {
      ...this.accentDictStatus,
      state: "loading",
      error: null,
    };
    try {
      const { dict, fromCache } =
        await fetchAndCachePublicAccentDict(forceNetwork);
      this.accentDictStatus = {
        state: "ready",
        entryCount: dict.entryCount,
        updatedAt: dict.updatedAt,
        fromCache,
        error: null,
      };
      if (notify) {
        const sourceNote = fromCache ? "キャッシュから復元" : "取得して保存";
        this.deps.onNotice?.(
          `公開アクセント辞書（${dict.entryCount.toLocaleString("ja-JP")} 語）を${sourceNote}しました`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.accentDictStatus = {
        ...this.accentDictStatus,
        state: "error",
        error: msg,
      };
      if (notify) {
        this.deps.onNotice?.(
          `公開アクセント辞書の取得に失敗しました（内蔵の放送アクセント規則で継続します）: ${msg}`,
        );
      }
    }
  }

  private async restoreCachedAccentDict(): Promise<void> {
    const cached = await loadCachedPublicAccentDict();
    if (!cached) return;
    this.accentDictStatus = {
      state: "ready",
      entryCount: cached.entryCount,
      updatedAt: cached.updatedAt,
      fromCache: true,
      error: null,
    };
  }

  private collectPresetStopHints(): StopPronunciationHint[] {
    const preset = this.deps.getPreset();
    const hints: StopPronunciationHint[] = [];
    const routeName = preset.meta.routeName.trim();
    if (routeName) {
      hints.push({ surface: routeName });
    }
    for (const dir of Object.values(preset.directions)) {
      for (const stop of dir.stops) {
        const surface = stop.name.trim();
        if (!surface) continue;
        hints.push({
          surface,
          reading: stop.reading?.trim() || undefined,
        });
      }
    }
    return hints;
  }

  private async synthesizeWavBytes(
    styleId: number,
    text: string,
  ): Promise<Uint8Array> {
    if (
      this.prefs.naturalIntonation &&
      !getLoadedPublicAccentDict() &&
      this.accentDictStatus.state === "idle"
    ) {
      await this.refreshPublicAccentDict(false, false);
    }
    return synthesizeVoicevoxWav({
      port: this.prefs.port,
      styleId,
      text,
      speedScale: this.prefs.speedScale,
      pitchScale: this.prefs.pitchScale,
      intonationScale: this.prefs.intonationScale,
      volumeScale: this.prefs.volumeScale,
      naturalIntonation: this.prefs.naturalIntonation,
      stopHints: this.collectPresetStopHints(),
      publicDict: getLoadedPublicAccentDict(),
    });
  }

  private assignManualTarget(hashId: string): void {
    const preset = this.deps.getPreset();
    const target = this.manualAssignTarget;
    if (target === "common:arriveOpenAudioId") {
      preset.commonAudio.arriveOpenAudioId = hashId;
    } else if (target === "common:departCloseAudioId") {
      preset.commonAudio.departCloseAudioId = hashId;
    } else if (target === "common:chimeAudioId") {
      preset.commonAudio.chimeAudioId = hashId;
    } else if (target.startsWith("group:")) {
      appendAudiosToGroupInPreset(preset, target.slice(6), [hashId]);
    } else if (target.startsWith("interrupt:")) {
      const intrId = target.slice(10);
      const intr = preset.interrupts.find((item) => item.id === intrId);
      if (intr) intr.playAudioId = hashId;
    }
  }

  private pruneReplacedVoicevox(candidateIds: Iterable<string>): void {
    const res = removeOrphanedReplacedVoicevoxAssets({
      preset: this.deps.getPreset(),
      candidateHashIds: candidateIds,
      audioBlobs: this.deps.getAudioBlobs(),
      audioUrls: this.deps.getAudioUrls(),
    });
    if (res.removed > 0) {
      this.deps.setAudioBlobs(res.nextBlobs);
      this.deps.setAudioUrls(res.nextUrls);
    }
  }

  private revokePreviewTempUrl(): void {
    if (this.previewTempUrl) {
      URL.revokeObjectURL(this.previewTempUrl);
      this.previewTempUrl = null;
    }
  }
}
