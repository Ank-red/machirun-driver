<script lang="ts">
  // --- Imports ---

  import type { SegmentedItem } from "aquarim";
  import {
    Badge,
    Button,
    Callout,
    Chip,
    Dialog,
    FileTrigger,
    IconButton,
    NumberInput,
    SegmentedButton,
    Select,
    TextInput,
  } from "aquarim/svelte";
  import {
    MAX_FARE_STAGE_COUNT,
    MIN_FARE_STAGE_COUNT,
  } from "../core/lcdFareStage.ts";
  import type { DirectionId, RoutePreset } from "../core/types.ts";
  import type { FareStageDialogTab } from "../states/editorFareStageState.svelte.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";

  // --- Props ---

  let {
    preset,
    editor,
  }: {
    preset: RoutePreset;
    editor: EditorState;
  } = $props();

  const fs = $derived(editor.fareStage);

  let slotOptions = $derived(
    Object.entries(preset.layerSlots).map(([key, slot]) => ({
      value: key,
      label: slot.name,
    })),
  );

  let tabItems = $derived<readonly SegmentedItem<FareStageDialogTab>[]>([
    {
      value: "transitions",
      label: "停留所ごとのステージ移行",
      icon: "alt_route",
      badge: fs.transitionCount,
    },
    {
      value: "builder",
      label: "運賃表画像を自動生成・一括読込",
      icon: "auto_awesome",
    },
  ]);

  let directionItems = $derived<readonly SegmentedItem<DirectionId>[]>(
    (["outbound", "inbound"] as const).map((dir) => ({
      value: dir,
      label:
        preset.directions[dir].label.trim() ||
        (dir === "inbound" ? "上り" : "下り"),
    })),
  );

  let stageImageOptions = $derived([
    { value: "", label: "前の停留所を引き継ぐ" },
    ...editor.sortedImageAssets.map(([id, asset]) => ({
      value: id,
      label: `切替: ${asset.originalName}`,
    })),
  ]);

  let stageNumbers = $derived(
    Array.from({ length: fs.builderConfig.stageCount }, (_, i) => i + 1),
  );

  let oppositeDirectionLabel = $derived(
    preset.directions[
      fs.targetDirection === "outbound" ? "inbound" : "outbound"
    ]?.label || (fs.targetDirection === "outbound" ? "上り" : "下り"),
  );
</script>

<!-- 運賃表自動生成 & 停留所ごとのステージ移行設定ダイアログ -->
<Dialog
  bind:open={fs.dialogOpen}
  title="運賃表・ステージ移行設定"
  icon="table_chart"
  size="xl"
  fillHeight
  mobileFullscreen
  onClose={() => fs.closeDialog()}
>
  {#snippet headerActions()}
    {#if slotOptions.length > 1}
      <div class="header-slot-select">
        <Select
          value={fs.targetSlotKey}
          options={slotOptions}
          ariaLabel="対象の連動画像枠"
          full
          onchange={(val) => {
            fs.targetSlotKey = String(val);
          }}
        />
      </div>
    {/if}
  {/snippet}

  <div class="aq-stack aq-gap-4">
    <SegmentedButton
      bind:value={fs.activeTab}
      options={tabItems}
      ariaLabel="ステージ設定メニュー"
    />

    {#if fs.activeTab === "transitions"}
      <!-- 1. 停留所ごとのステージ移行一覧 -->
      <div class="aq-stack aq-gap-3">
        <div class="aq-cluster toolbar-row">
          {#if !editor.isSingleDirectionRoute}
            <SegmentedButton
              bind:value={fs.targetDirection}
              options={directionItems}
              size="sm"
              ariaLabel="対象方向"
            />
          {/if}

          <FileTrigger
            buttonLabel="手持ち画像を一括追加"
            icon="upload_file"
            accept="image/*"
            multiple
            variant="outlined"
            disabled={editor.isConverting}
            onFiles={(files) => void fs.importStageImageFiles(files)}
          />

          <Button
            variant="outlined"
            size="sm"
            icon="auto_fix_high"
            disabled={fs.candidateStageIds.length === 0 ||
              fs.stopAssignments.length === 0}
            title="登録済みのステージ画像を始発から終点まで均等間隔の停留所へ自動配置します"
            onclick={() => fs.applyEvenDistribution()}
          >
            均等に割り振る
          </Button>

          <Button
            variant="outlined"
            size="sm"
            icon="format_list_numbered"
            disabled={fs.candidateStageIds.length === 0 ||
              fs.stopAssignments.length === 0}
            title="始発から1停留所進むごとに次のステージへ移行するよう設定します"
            onclick={() => fs.applyStepwiseDistribution()}
          >
            1停留所ずつ進める
          </Button>

          {#if !editor.isSingleDirectionRoute && fs.hasOppositeTransitions}
            <Button
              variant="outlined"
              size="sm"
              icon="swap_horiz"
              disabled={fs.stopAssignments.length === 0}
              title={`${oppositeDirectionLabel}に設定したステージ切替区間をもとに逆順で設定します`}
              onclick={() => fs.applyMirrorFromOpposite()}
            >
              {oppositeDirectionLabel}から逆順反映
            </Button>
          {/if}

          <Button
            variant="outlined"
            size="sm"
            icon="ink_eraser"
            disabled={fs.transitionCount === 0}
            onclick={() => fs.clearCurrentDirectionAssignments()}
          >
            すべて解除
          </Button>
        </div>

        {#if editor.sortedImageAssets.length === 0}
          <Callout tone="info" title="ステージ画像が未登録です">
            「運賃表画像を自動生成・一括読込」タブから自動生成するか、「手持ち画像を一括追加」から読み込んでください。
            {#snippet actions()}
              <Button
                variant="filled"
                size="sm"
                icon="auto_awesome"
                onclick={() => (fs.activeTab = "builder")}
              >
                運賃表を自動生成する
              </Button>
            {/snippet}
          </Callout>
        {/if}

        {#if fs.stopAssignments.length === 0}
          <p class="aq-muted guide-note">
            この方向にはまだ停留所が登録されていません。先に「運行・ダイヤ」からダイヤ読込または停留所追加を行ってください。
          </p>
        {:else}
          <p class="aq-muted guide-note">
            運賃が変わる停留所だけ画像を選ぶと、次の切替停留所まで自動的にそのステージ画像が引き継がれます。
          </p>

          <div class="aq-stack aq-gap-1">
            {#each fs.stopAssignments as row (row.stopId)}
              <div
                class={[
                  "aq-cluster stop-stage-row",
                  row.isTransition && "is-transition",
                ]}
              >
                <Badge value={`#${row.stopIndex + 1}`} tone="neutral" />
                <strong class="aq-truncate stop-label">{row.stopName}</strong>

                <div class="stage-select-grow">
                  <Select
                    value={row.explicitImageId}
                    options={stageImageOptions}
                    searchable={stageImageOptions.length >= 10}
                    ariaLabel={`${row.stopName} のステージ移行設定`}
                    full
                    onchange={(val) =>
                      fs.assignStopStage(row.stopIndex, String(val))}
                  />
                </div>

                <Chip
                  label={row.isTransition
                    ? `移行: ${row.effectiveLabel}`
                    : `継続: ${row.effectiveLabel}`}
                  tone={row.isTransition ? "primary" : "neutral"}
                />
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {:else}
      <!-- 2. 運賃表ステージ画像の自動生成ビルダー -->
      <div class="aq-stack aq-gap-4">
        <div class="builder-top-grid">
          <NumberInput
            value={fs.builderConfig.stageCount}
            min={MIN_FARE_STAGE_COUNT}
            max={MAX_FARE_STAGE_COUNT}
            label="ステージ数 (1〜12)"
            onchange={(v) => fs.setStageCount(v)}
          />

          <Select
            value={String(fs.builderConfig.columns)}
            label="横の列数"
            full
            options={[
              { value: "2", label: "2 列" },
              { value: "3", label: "3 列（標準）" },
              { value: "4", label: "4 列" },
            ]}
            onchange={(val) => fs.setColumns(Number(val))}
          />

          <Select
            value={fs.builderConfig.styleMode}
            label="描画スタイル"
            full
            options={[
              {
                value: "text-only",
                label: "文字のみ（透過・背景枠重ね用）",
              },
              {
                value: "boxed",
                label: "整理券番号・枠付き（単体表示用）",
              },
            ]}
            onchange={(val) =>
              fs.setStyleMode(val === "boxed" ? "boxed" : "text-only")}
          />

          <TextInput bind:value={fs.builderConfig.unitSuffix} label="単位" />
        </div>

        <!-- 運賃区分と初乗り・加算額 -->
        <div class="aq-stack aq-gap-3 sub-box">
          <div class="aq-cluster box-head">
            <strong class="box-title">運賃区分（大人・子供・まめ等）</strong>
            <div class="aq-cluster">
              <Button
                variant="outlined"
                size="sm"
                icon="add"
                disabled={fs.builderConfig.categories.length >= 4}
                onclick={() => fs.addCategory()}
              >
                区分を追加
              </Button>
              <Button
                variant="outlined"
                size="sm"
                icon="calculate"
                onclick={() => fs.recalculateFromStep()}
              >
                初乗り＋加算額で全ステージ再計算
              </Button>
            </div>
          </div>

          {#each fs.builderConfig.categories as cat, cIdx (cat.id)}
            <div class="category-row">
              <TextInput bind:value={cat.label} label="区分名" />
              <NumberInput
                value={cat.baseFare}
                min={0}
                step={10}
                label="初乗り"
                onchange={(v) =>
                  fs.setCategoryLinearFare(cIdx, "baseFare", String(v))}
              />
              <NumberInput
                value={cat.stepFare}
                min={0}
                step={10}
                label="加算額"
                onchange={(v) =>
                  fs.setCategoryLinearFare(cIdx, "stepFare", String(v))}
              />
              <div class="cat-remove-align">
                <IconButton
                  icon="delete"
                  size="sm"
                  ariaLabel={`${cat.label} を削除`}
                  disabled={fs.builderConfig.categories.length <= 1}
                  onclick={() => fs.removeCategory(cIdx)}
                />
              </div>
            </div>
          {/each}
        </div>

        <!-- 各ステージの個別金額テーブル -->
        <div class="aq-stack aq-gap-2 sub-box">
          <strong class="box-title">
            ステージ別の金額（個別変更もできます）
          </strong>
          <div class="matrix-scroll">
            <table class="fare-matrix-table">
              <thead>
                <tr>
                  <th scope="col">区分</th>
                  {#each stageNumbers as stNo (stNo)}
                    <th scope="col" class="mono-num">ステージ {stNo}</th>
                  {/each}
                </tr>
              </thead>
              <tbody>
                {#each fs.builderConfig.categories as cat, cIdx (cat.id)}
                  <tr>
                    <th scope="row" class="row-cat-label">{cat.label}</th>
                    {#each stageNumbers as stNo, sIdx (stNo)}
                      <td>
                        <div class="aq-input-box cell-input">
                          <input
                            id={`fare-stage-cell-${cat.id}-${stNo}`}
                            type="number"
                            class="aq-input mono-num"
                            min="0"
                            step="10"
                            aria-label={`${cat.label} ステージ ${stNo} の金額`}
                            value={cat.stageFares[sIdx] ?? 0}
                            onchange={(e) => {
                              fs.setCategoryStageFare(
                                cIdx,
                                sIdx,
                                e.currentTarget.value,
                              );
                              e.currentTarget.value = String(
                                cat.stageFares[sIdx] ?? 0,
                              );
                            }}
                          />
                        </div>
                      </td>
                    {/each}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>

        <div class="aq-cluster builder-footer">
          <FileTrigger
            buttonLabel="手持ちのステージ画像を一括読込"
            icon="upload_file"
            accept="image/*"
            multiple
            variant="outlined"
            disabled={fs.isGenerating || editor.isConverting}
            onFiles={(files) => void fs.importStageImageFiles(files)}
          />
          <Button
            variant="filled"
            icon="auto_awesome"
            loading={fs.isGenerating}
            disabled={fs.isGenerating || editor.isConverting}
            onclick={() => void fs.generateAndApplyFareStages()}
          >
            {fs.isGenerating
              ? "運賃表画像を生成中..."
              : `${fs.builderConfig.stageCount} ステージ分の運賃表を生成して LCD に配置`}
          </Button>
        </div>
      </div>
    {/if}
  </div>
</Dialog>

<style>
  .box-head,
  .builder-footer {
    justify-content: space-between;
    align-items: center;
  }

  .box-title {
    font-size: 0.88rem;
  }

  .builder-top-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 11.5rem), 1fr));
    gap: var(--aq-space-3);
  }

  .cat-remove-align {
    display: flex;
    align-items: flex-end;
    padding-block-end: 0.2rem;
  }

  .category-row {
    display: grid;
    grid-template-columns:
      minmax(7rem, 1.3fr) repeat(2, minmax(7rem, 1fr))
      auto;
    align-items: end;
    gap: var(--aq-space-2);
  }

  .cell-input {
    min-inline-size: 5.5rem;
  }

  .fare-matrix-table {
    inline-size: 100%;
    font-size: 0.85rem;
    border-collapse: collapse;
  }

  .fare-matrix-table th,
  .fare-matrix-table td {
    padding: 0.35rem 0.4rem;
    text-align: start;
    white-space: nowrap;
  }

  .guide-note {
    margin: 0;
    font-size: 0.85rem;
  }

  .header-slot-select {
    min-inline-size: 11rem;
    max-inline-size: 15rem;
  }

  .matrix-scroll {
    inline-size: 100%;
    overflow-x: auto;
  }

  .row-cat-label {
    font-weight: 700;
  }

  .stage-select-grow {
    flex: 1 1 14rem;
    min-inline-size: 0;
  }

  .stop-label {
    flex: 0.9 1 8rem;
    font-size: 0.88rem;
  }

  .stop-stage-row {
    align-items: center;
    padding: 0.4rem 0.65rem;
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-inline-start: 3px solid var(--outline-variant);
    border-radius: var(--aq-radius-sm);
  }

  .stop-stage-row.is-transition {
    border-inline-start-color: var(--primary);
  }

  .sub-box {
    padding: var(--aq-space-3);
    background-color: var(--surface-container-low);
    border: 1px solid var(--outline-variant);
    border-radius: var(--aq-radius-md);
  }

  .toolbar-row {
    align-items: center;
  }

  @media (max-width: 680px) {
    .category-row {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
