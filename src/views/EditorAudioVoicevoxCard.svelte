<script lang="ts">
  // --- Imports ---

  import type { SegmentedItem } from "aquarim";
  import {
    Button,
    Callout,
    Card,
    Chip,
    NumberInput,
    Progress,
    SegmentedButton,
    Select,
    Switch,
    TextArea,
    TextInput,
  } from "aquarim/svelte";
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
    readonly SegmentedItem<VoicevoxBatchDirection>[]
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
<Card
  as="article"
  headingLevel={2}
  title="VOICEVOX 連携"
  icon="record_voice_over"
>
  {#snippet headerActions()}
    {#if vv.status.available}
      <Chip
        label={`接続中 ${vv.status.version ? `v${vv.status.version}` : ""}`.trim()}
        icon="check_circle"
        tone="success"
      />
    {:else}
      <Chip label="未検出" icon="cloud_off" tone="neutral" />
    {/if}

    <div class="port-box">
      <NumberInput
        bind:value={vv.prefs.port}
        min={1024}
        max={65535}
        showSteppers={false}
        ariaLabel="VOICEVOX ポート番号"
        onchange={() => vv.savePrefs()}
      />
    </div>

    <Button
      variant="outlined"
      size="sm"
      icon="refresh"
      loading={vv.isChecking}
      disabled={vv.isChecking || vv.batchProgress !== null}
      onclick={() => void vv.refreshEngine(true)}
    >
      {vv.isChecking ? "確認中" : "再検出"}
    </Button>
  {/snippet}

  <div class="aq-stack aq-gap-4">
    {#if vv.status.error}
      <Callout tone="error">{vv.status.error}</Callout>
    {/if}

    {#if !vv.status.available}
      <p class="aq-muted vv-note">
        VOICEVOX
        を起動して「再検出」を押すと、停留所アナウンス・手動セリフ・クレジット広告放送を自動生成して
        <code>.mchrn</code> に組み込めます（未起動環境でも手動音声ファイルはそのまま使えます）。
      </p>
    {:else}
      <!-- 話者・音声パラメータ -->
      <div class="vv-speaker-grid">
        <Select
          value={vv.prefs.selectedStyleId !== null
            ? String(vv.prefs.selectedStyleId)
            : ""}
          options={vv.styleOptions}
          searchable
          searchPlaceholder="話者・スタイルを検索..."
          label="話者・スタイル"
          full
          onchange={(val) => vv.setSelectedStyleId(String(val))}
        />

        <NumberInput
          bind:value={vv.prefs.speedScale}
          min={0.5}
          max={2}
          step={0.05}
          label="話速"
          onchange={() => vv.savePrefs()}
        />

        <NumberInput
          bind:value={vv.prefs.pitchScale}
          min={-0.15}
          max={0.15}
          step={0.01}
          label="音高"
          onchange={() => vv.savePrefs()}
        />

        <NumberInput
          bind:value={vv.prefs.intonationScale}
          min={0}
          max={2}
          step={0.05}
          label="抑揚"
          onchange={() => vv.savePrefs()}
        />

        <div class="reset-btn-align">
          <Button
            variant="outlined"
            size="sm"
            icon="restart_alt"
            onclick={() => vv.resetVoiceParams()}
          >
            標準値
          </Button>
        </div>
      </div>

      <!-- 公開アクセント辞書・自然なイントネーション自動補正 -->
      <div class="aq-stack aq-gap-2 vv-block">
        <Switch
          bind:checked={vv.prefs.naturalIntonation}
          label="自然なイントネーション自動補正（公開アクセント辞書＋放送規則）"
          description={`複合駅名・停留所名のフレーズ結合とアクセント核推定、VOICEVOX モーラピッチ再計算に加え、公開アクセントデータをローカルキャッシュして自然な抑揚へ補正します（出典: ${vv.accentDictCredit}）。`}
          onchange={(checked) => {
            vv.savePrefs();
            if (checked && vv.accentDictStatus.state === "idle") {
              void vv.refreshPublicAccentDict(false, false);
            }
          }}
        />

        <div class="aq-cluster dict-row">
          {#if vv.accentDictStatus.state === "ready"}
            <Chip
              label={`公開辞書 ${vv.accentDictStatus.entryCount.toLocaleString("ja-JP")} 語`}
              icon="menu_book"
              tone="primary"
            />
          {:else if vv.accentDictStatus.state === "loading"}
            <Chip label="辞書取得中..." icon="sync" tone="info" />
          {:else if vv.accentDictStatus.state === "error"}
            <Chip label="内蔵規則のみ" icon="info" tone="neutral" />
          {:else}
            <Chip
              label="公開辞書 未取得"
              icon="cloud_download"
              tone="neutral"
            />
          {/if}

          <Button
            variant="outlined"
            size="sm"
            icon="download"
            disabled={isBusy || vv.accentDictStatus.state === "loading"}
            onclick={() => void vv.refreshPublicAccentDict(true, true)}
          >
            {vv.accentDictStatus.state === "ready"
              ? "辞書を更新"
              : "公開辞書を取得"}
          </Button>
        </div>
      </div>

      <!-- 一括自動生成 + クレジット広告放送連結 -->
      <div class="aq-stack aq-gap-3 vv-block">
        <div class="aq-cluster block-head">
          <strong class="block-title">停留所アナウンス一括生成</strong>
          {#if !editor.isSingleDirectionRoute}
            <SegmentedButton
              value={vv.batchDirection}
              options={batchDirectionOptions}
              size="sm"
              ariaLabel="一括生成の対象方向"
              onchange={(val) => {
                vv.batchDirection = val as VoicevoxBatchDirection;
              }}
            />
          {/if}
        </div>

        <div class="vv-two-col">
          <Select
            value={vv.prefs.overwritePolicy}
            options={overwritePolicyOptions}
            label="上書き保護"
            full
            onchange={(val) => {
              vv.prefs.overwritePolicy = val as VoicevoxOverwritePolicy;
              vv.savePrefs();
            }}
          />

          <Switch
            bind:checked={vv.prefs.enableCreditAd}
            label="クレジット広告放送を自動生成して連結"
            onchange={() => vv.savePrefs()}
          />
        </div>

        <div class="vv-two-col">
          <TextInput
            bind:value={vv.prefs.announceTemplate}
            label="通常案内（{stop} 優先）"
            onchange={() => vv.savePrefs()}
          />
          <TextInput
            bind:value={vv.prefs.terminalTemplate}
            label="終点案内"
            onchange={() => vv.savePrefs()}
          />
        </div>

        {#if vv.prefs.enableCreditAd}
          <div class="vv-two-col">
            <Select
              value={vv.prefs.creditAdPlacement}
              options={creditAdPlacementOptions}
              label="クレジット広告の連結先"
              full
              onchange={(val) => {
                vv.prefs.creditAdPlacement = val as VoicevoxCreditAdPlacement;
                vv.savePrefs();
              }}
            />
            <TextInput
              bind:value={vv.prefs.creditAdTemplate}
              label={"クレジット広告セリフ（{speaker}）"}
              onchange={() => vv.savePrefs()}
            />
          </div>
        {/if}

        {#if vv.batchProgress}
          <div class="aq-stack aq-gap-2">
            <div class="aq-cluster block-head">
              <strong class="block-title">
                生成中: {vv.batchProgress.label}
              </strong>
              <span class="mono-num progress-count">
                {vv.batchProgress.current} / {vv.batchProgress.total}
              </span>
              <Button
                variant="outlined"
                size="sm"
                icon="stop"
                onclick={() => vv.cancelBatch()}
              >
                中断
              </Button>
            </div>
            <Progress
              value={vv.batchProgress.current}
              max={vv.batchProgress.total}
              ariaLabel="停留所アナウンス一括生成の進捗"
            />
          </div>
        {:else}
          <div class="aq-cluster">
            <Button
              variant="filled"
              size="sm"
              icon="auto_awesome"
              disabled={isBusy || !vv.selectedSpeakerInfo}
              onclick={() => void vv.runBatchSynthesis()}
            >
              一括生成して組み込む
            </Button>
            <Button
              variant="outlined"
              size="sm"
              icon="campaign"
              disabled={isBusy || !vv.selectedSpeakerInfo}
              onclick={() => void vv.synthesizeCreditAdOnly()}
            >
              クレジット広告音声のみ生成
            </Button>
          </div>
        {/if}
      </div>

      <!-- 手動セリフ合成 -->
      <div class="aq-stack aq-gap-3 vv-block">
        <strong class="block-title">手動セリフ合成</strong>

        <TextArea
          bind:value={vv.manualText}
          rows={2}
          label="読み上げセリフ"
          placeholder="自由な車内アナウンスや広告セリフを入力"
        />

        <div class="vv-two-col">
          <TextInput
            bind:value={vv.manualName}
            label="表示名（任意）"
            placeholder="例: 折り返し案内"
          />
          <Select
            value={vv.manualAssignTarget}
            options={manualTargetOptions}
            label="割当先"
            full
            onchange={(val) => {
              vv.manualAssignTarget = String(val);
            }}
          />
        </div>

        <div class="aq-cluster">
          <Button
            variant="outlined"
            size="sm"
            icon="play_arrow"
            disabled={isBusy ||
              !vv.manualText.trim() ||
              !vv.selectedSpeakerInfo}
            onclick={() => void vv.previewText(vv.manualText)}
          >
            試聴
          </Button>
          <Button
            variant="filled"
            size="sm"
            icon="add_circle"
            disabled={isBusy ||
              !vv.manualText.trim() ||
              !vv.selectedSpeakerInfo}
            onclick={() => void vv.synthesizeManual()}
          >
            合成して登録
          </Button>
        </div>
      </div>
    {/if}
  </div>
</Card>

<style>
  .block-head {
    justify-content: space-between;
    align-items: center;
  }

  .block-title {
    font-size: 0.88rem;
  }

  .dict-row {
    align-items: center;
  }

  .port-box {
    inline-size: 6rem;
  }

  .progress-count {
    font-size: 0.84rem;
  }

  .reset-btn-align {
    display: flex;
    align-items: flex-end;
  }

  .vv-block {
    padding: var(--aq-space-3);
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .vv-note {
    margin: 0;
    font-size: 0.86rem;
  }

  .vv-speaker-grid {
    display: grid;
    grid-template-columns:
      minmax(13rem, 2fr)
      repeat(3, minmax(7.5rem, 1fr))
      auto;
    align-items: end;
    gap: var(--aq-space-3);
  }

  .vv-two-col {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
    align-items: center;
    gap: var(--aq-space-3);
  }

  @media (max-width: 960px) {
    .vv-speaker-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
