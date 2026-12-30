<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import type { RoutePreset } from "../core/types.ts";
  import type {
    VoicevoxCreditAdPlacement,
    VoicevoxOverwritePolicy,
  } from "../core/voicevox.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";
  import type { VoicevoxBatchDirection } from "../states/editorVoicevoxState.svelte.ts";

  // --- Props ---

  let {
    preset = $bindable(),
    editor,
  }: {
    preset: RoutePreset;
    editor: EditorState;
  } = $props();

  // --- Constants & Derived ---

  const vv = $derived(editor.voicevox);

  const overwritePolicyOptions: {
    value: VoicevoxOverwritePolicy;
    label: string;
  }[] = [
    {
      value: "voicevox_and_unassigned",
      label: "手動ファイルを保護（未設定・VOICEVOXのみ更新）",
    },
    { value: "unassigned_only", label: "音声未設定の停留所のみ生成" },
    { value: "overwrite_all", label: "すべての停留所を上書き生成" },
  ];

  const creditAdPlacementOptions: {
    value: VoicevoxCreditAdPlacement;
    label: string;
  }[] = [
    { value: "terminal", label: "終点案内に連結（既定）" },
    { value: "first_announce", label: "最初の次停留所案内に連結" },
    { value: "both_ends", label: "最初と終点の両方に連結" },
    { value: "all", label: "すべての停留所案内に連結" },
    { value: "asset_only", label: "クレジット広告音声の生成のみ" },
  ];

  let batchDirectionOptions = $derived<
    { value: VoicevoxBatchDirection; label: string }[]
  >([
    { value: "both", label: "上下両方" },
    {
      value: "outbound",
      label: preset.directions.outbound?.label || "下り",
    },
    {
      value: "inbound",
      label: preset.directions.inbound?.label || "上り",
    },
  ]);

  let manualTargetOptions = $derived([
    { value: "library", label: "音声一覧へ登録のみ" },
    { value: "common:arriveOpenAudioId", label: "共通音: 開け音" },
    { value: "common:departCloseAudioId", label: "共通音: 閉め音" },
    { value: "common:chimeAudioId", label: "共通音: チャイム" },
    ...editor.sortedAudioGroups.map(([no, grp]) => ({
      value: `group:${no}`,
      label: `グループ末尾: #${no} ${grp.name}`,
    })),
    ...preset.interrupts.map((intr) => ({
      value: `interrupt:${intr.id}`,
      label: `割り込み: ${intr.label}`,
    })),
  ]);

  let isBusy = $derived(
    vv.isChecking ||
      vv.isSynthesizing ||
      vv.batchProgress !== null ||
      editor.isConverting,
  );
</script>

<!-- VOICEVOX 連携・一括生成・手動セリフ合成・クレジット広告放送 -->
<article class="border round surface-container-low voicevox-card">
  <div class="row wrap vv-header-row">
    <h2 class="section-heading max no-margin">
      <i>record_voice_over</i>
      <span>VOICEVOX 連携</span>
    </h2>

    {#if vv.status.available}
      <span class="chip tiny primary no-margin mono-num">
        <i>check_circle</i>
        <span>
          接続中 {vv.status.version ? `v${vv.status.version}` : ""}
        </span>
      </span>
    {:else}
      <span class="chip tiny border no-margin">
        <i>cloud_off</i>
        <span>未検出</span>
      </span>
    {/if}

    <div class="field label border small vv-port-field no-margin">
      <input
        id="vv-port-input"
        name="voicevoxPort"
        type="number"
        class="mono-num"
        min="1024"
        max="65535"
        value={vv.prefs.port}
        onchange={(e) => {
          const trimmed = e.currentTarget.value.trim();
          if (trimmed && Number.isFinite(Number(trimmed))) {
            vv.prefs.port = Number(trimmed);
          }
          vv.savePrefs();
          e.currentTarget.value = String(vv.prefs.port);
        }}
      />
      <label for="vv-port-input">ポート</label>
    </div>

    <button
      type="button"
      class="border small no-margin"
      disabled={vv.isChecking || vv.batchProgress !== null}
      onclick={() => void vv.refreshEngine(true)}
    >
      <i>{vv.isChecking ? "sync" : "refresh"}</i>
      <span>{vv.isChecking ? "確認中" : "再検出"}</span>
    </button>
  </div>

  {#if vv.status.error}
    <p class="small-text error-text no-margin vv-wrap">
      {vv.status.error}
    </p>
  {/if}

  {#if !vv.status.available}
    <p class="small-text muted-text no-margin">
      VOICEVOX
      を起動して「再検出」を押すと、停留所アナウンス・手動セリフ・クレジット広告放送を自動生成して
      .mchrn
      に組み込めます（未起動環境でも手動音声ファイルはそのまま使えます）。
    </p>
  {/if}

  {#if vv.status.available}
    <div class="small-space"></div>

    <!-- 話者・音声パラメータ -->
    <div class="vv-speaker-grid">
      <FieldDropdown
        value={vv.prefs.selectedStyleId !== null
          ? String(vv.prefs.selectedStyleId)
          : ""}
        options={vv.styleOptions}
        label="話者・スタイル"
        full={true}
        onchange={(val) => vv.setSelectedStyleId(val)}
      />

      <div class="field label border small no-margin">
        <input
          id="vv-speed-scale"
          name="voicevoxSpeedScale"
          type="number"
          class="mono-num"
          min="0.5"
          max="2.0"
          step="0.05"
          value={vv.prefs.speedScale}
          onchange={(e) => {
            const trimmed = e.currentTarget.value.trim();
            if (trimmed && Number.isFinite(Number(trimmed))) {
              vv.prefs.speedScale = Math.min(2, Math.max(0.5, Number(trimmed)));
              vv.savePrefs();
            }
            e.currentTarget.value = String(vv.prefs.speedScale);
          }}
        />
        <label for="vv-speed-scale">話速</label>
      </div>

      <div class="field label border small no-margin">
        <input
          id="vv-pitch-scale"
          name="voicevoxPitchScale"
          type="number"
          class="mono-num"
          min="-0.15"
          max="0.15"
          step="0.01"
          value={vv.prefs.pitchScale}
          onchange={(e) => {
            const trimmed = e.currentTarget.value.trim();
            if (trimmed && Number.isFinite(Number(trimmed))) {
              vv.prefs.pitchScale = Math.min(
                0.15,
                Math.max(-0.15, Number(trimmed)),
              );
              vv.savePrefs();
            }
            e.currentTarget.value = String(vv.prefs.pitchScale);
          }}
        />
        <label for="vv-pitch-scale">音高</label>
      </div>

      <div class="field label border small no-margin">
        <input
          id="vv-intonation-scale"
          name="voicevoxIntonationScale"
          type="number"
          class="mono-num"
          min="0"
          max="2.0"
          step="0.05"
          value={vv.prefs.intonationScale}
          onchange={(e) => {
            const trimmed = e.currentTarget.value.trim();
            if (trimmed && Number.isFinite(Number(trimmed))) {
              vv.prefs.intonationScale = Math.min(
                2,
                Math.max(0, Number(trimmed)),
              );
              vv.savePrefs();
            }
            e.currentTarget.value = String(vv.prefs.intonationScale);
          }}
        />
        <label for="vv-intonation-scale">抑揚</label>
      </div>

      <button
        type="button"
        class="border small no-margin"
        onclick={() => vv.resetVoiceParams()}
      >
        <i>restart_alt</i>
        <span>標準値</span>
      </button>
    </div>

    <div class="small-space"></div>

    <!-- 公開アクセント辞書・自然なイントネーション自動補正 -->
    <div class="surface-container round small-padding vv-block">
      <div class="row wrap vv-header-row">
        <label class="switch max">
          <input
            id="vv-natural-intonation"
            name="voicevoxNaturalIntonation"
            type="checkbox"
            bind:checked={vv.prefs.naturalIntonation}
            onchange={() => {
              vv.savePrefs();
              if (
                vv.prefs.naturalIntonation &&
                vv.accentDictStatus.state === "idle"
              ) {
                void vv.refreshPublicAccentDict(false, false);
              }
            }}
          />
          <span class="small-text bold">
            自然なイントネーション自動補正（公開アクセント辞書＋放送規則）
          </span>
        </label>

        {#if vv.accentDictStatus.state === "ready"}
          <span class="chip tiny primary no-margin mono-num">
            <i>menu_book</i>
            <span>
              公開辞書 {vv.accentDictStatus.entryCount.toLocaleString("ja-JP")} 語
            </span>
          </span>
        {:else if vv.accentDictStatus.state === "loading"}
          <span class="chip tiny border no-margin">
            <i>sync</i>
            <span>辞書取得中...</span>
          </span>
        {:else if vv.accentDictStatus.state === "error"}
          <span class="chip tiny border no-margin">
            <i>info</i>
            <span>内蔵規則のみ</span>
          </span>
        {:else}
          <span class="chip tiny border no-margin">
            <i>cloud_download</i>
            <span>公開辞書 未取得</span>
          </span>
        {/if}

        <button
          type="button"
          class="border small no-margin"
          disabled={isBusy || vv.accentDictStatus.state === "loading"}
          onclick={() => void vv.refreshPublicAccentDict(true, true)}
        >
          <i>download</i>
          <span>
            {vv.accentDictStatus.state === "ready"
              ? "辞書を更新"
              : "公開辞書を取得"}
          </span>
        </button>
      </div>

      <p class="small-text muted-text no-margin vv-wrap">
        複合駅名・停留所名のフレーズ結合とアクセント核推定、VOICEVOX
        モーラピッチ再計算に加え、公開アクセントデータをローカルキャッシュして自然な抑揚へ補正します（出典:
        {vv.accentDictCredit}）。
      </p>
    </div>

    <div class="small-space"></div>

    <!-- 一括自動生成 + クレジット広告放送連結 -->
    <div class="surface-container round small-padding vv-block">
      <div class="row wrap">
        <span class="small-text bold max">停留所アナウンス一括生成</span>
        {#if !editor.isSingleDirectionRoute}
          <FieldDropdown
            value={vv.batchDirection}
            options={batchDirectionOptions}
            ariaLabel="一括生成の対象方向"
            onchange={(val) => {
              vv.batchDirection = val as VoicevoxBatchDirection;
            }}
          />
        {/if}
      </div>

      <div class="vv-two-col">
        <FieldDropdown
          value={vv.prefs.overwritePolicy}
          options={overwritePolicyOptions}
          label="上書き保護"
          full={true}
          onchange={(val) => {
            vv.prefs.overwritePolicy = val as VoicevoxOverwritePolicy;
            vv.savePrefs();
          }}
        />
        <div class="vv-credit-toggle-box">
          <label class="switch">
            <input
              id="vv-enable-credit-ad"
              name="voicevoxEnableCreditAd"
              type="checkbox"
              bind:checked={vv.prefs.enableCreditAd}
              onchange={() => vv.savePrefs()}
            />
            <span class="small-text">クレジット広告放送を自動生成して連結</span>
          </label>
        </div>
      </div>

      <div class="vv-two-col">
        <div class="field label border small no-margin">
          <input
            id="vv-announce-tpl"
            name="voicevoxAnnounceTemplate"
            type="text"
            bind:value={vv.prefs.announceTemplate}
            onchange={() => vv.savePrefs()}
          />
          <label for="vv-announce-tpl">通常案内（&#123;stop&#125; 優先）</label>
        </div>
        <div class="field label border small no-margin">
          <input
            id="vv-terminal-tpl"
            name="voicevoxTerminalTemplate"
            type="text"
            bind:value={vv.prefs.terminalTemplate}
            onchange={() => vv.savePrefs()}
          />
          <label for="vv-terminal-tpl">終点案内</label>
        </div>
      </div>

      {#if vv.prefs.enableCreditAd}
        <div class="vv-two-col">
          <FieldDropdown
            value={vv.prefs.creditAdPlacement}
            options={creditAdPlacementOptions}
            label="クレジット広告の連結先"
            full={true}
            onchange={(val) => {
              vv.prefs.creditAdPlacement = val as VoicevoxCreditAdPlacement;
              vv.savePrefs();
            }}
          />
          <div class="field label border small no-margin">
            <input
              id="vv-credit-ad-tpl"
              name="voicevoxCreditAdTemplate"
              type="text"
              bind:value={vv.prefs.creditAdTemplate}
              onchange={() => vv.savePrefs()}
            />
            <label for="vv-credit-ad-tpl">
              クレジット広告セリフ（&#123;speaker&#125;）
            </label>
          </div>
        </div>
      {/if}

      {#if vv.batchProgress}
        <div class="vv-progress-box">
          <div class="row wrap">
            <span class="small-text bold max vv-wrap">
              生成中: {vv.batchProgress.label}
            </span>
            <span class="small-text mono-num">
              {vv.batchProgress.current} / {vv.batchProgress.total}
            </span>
            <button
              type="button"
              class="border small no-margin"
              onclick={() => vv.cancelBatch()}
            >
              <i>stop</i>
              <span>中断</span>
            </button>
          </div>
          <progress
            value={vv.batchProgress.current}
            max={vv.batchProgress.total}
          ></progress>
        </div>
      {:else}
        <div class="row wrap">
          <button
            type="button"
            class="primary small no-margin"
            disabled={isBusy || !vv.selectedSpeakerInfo}
            onclick={() => void vv.runBatchSynthesis()}
          >
            <i>auto_awesome</i>
            <span>一括生成して組み込む</span>
          </button>
          <button
            type="button"
            class="border small no-margin"
            disabled={isBusy || !vv.selectedSpeakerInfo}
            onclick={() => void vv.synthesizeCreditAdOnly()}
          >
            <i>campaign</i>
            <span>クレジット広告音声のみ生成</span>
          </button>
        </div>
      {/if}
    </div>

    <div class="small-space"></div>

    <!-- 手動セリフ合成 -->
    <div class="surface-container round small-padding vv-block">
      <span class="small-text bold">手動セリフ合成</span>
      <div class="field textarea label border small no-margin">
        <textarea
          id="vv-manual-text"
          name="voicevoxManualText"
          rows="2"
          bind:value={vv.manualText}
          placeholder="自由な車内アナウンスや広告セリフを入力"></textarea>
        <label for="vv-manual-text">読み上げセリフ</label>
      </div>

      <div class="vv-two-col">
        <div class="field label border small no-margin">
          <input
            id="vv-manual-name"
            name="voicevoxManualName"
            type="text"
            bind:value={vv.manualName}
            placeholder="例: 折り返し案内"
          />
          <label for="vv-manual-name">表示名（任意）</label>
        </div>
        <FieldDropdown
          value={vv.manualAssignTarget}
          options={manualTargetOptions}
          label="割当先"
          full={true}
          onchange={(val) => {
            vv.manualAssignTarget = val;
          }}
        />
      </div>

      <div class="row wrap">
        <button
          type="button"
          class="border small no-margin"
          disabled={isBusy || !vv.manualText.trim() || !vv.selectedSpeakerInfo}
          onclick={() => void vv.previewText(vv.manualText)}
        >
          <i>play_arrow</i>
          <span>試聴</span>
        </button>
        <button
          type="button"
          class="primary small no-margin"
          disabled={isBusy || !vv.manualText.trim() || !vv.selectedSpeakerInfo}
          onclick={() => void vv.synthesizeManual()}
        >
          <i>add_circle</i>
          <span>合成して登録</span>
        </button>
      </div>
    </div>
  {/if}
</article>

<style>
  .muted-text {
    opacity: 0.78;
  }

  .section-heading {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .voicevox-card {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .vv-block {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
  }

  .vv-credit-toggle-box {
    display: flex;
    align-items: center;
    min-width: 0;
  }

  .vv-header-row {
    align-items: center;
    gap: 0.5rem;
  }

  .vv-port-field {
    max-inline-size: 7.5rem;
    min-width: 6rem;
  }

  .vv-progress-box {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .vv-speaker-grid {
    display: grid;
    grid-template-columns:
      minmax(12rem, 2fr)
      repeat(3, minmax(4.5rem, 0.75fr))
      auto;
    align-items: center;
    gap: 0.5rem;
  }

  .vv-two-col {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
    gap: 0.5rem;
  }

  .vv-wrap {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  @media (max-width: 900px) {
    .vv-speaker-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
