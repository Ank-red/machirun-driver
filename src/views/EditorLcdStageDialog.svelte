<script lang="ts">
  // --- Imports ---

  import FieldDropdown from "../components/FieldDropdown.svelte";
  import FieldFileButton from "../components/FieldFileButton.svelte";
  import {
    MAX_FARE_STAGE_COUNT,
    MIN_FARE_STAGE_COUNT,
  } from "../core/lcdFareStage.ts";
  import type { DirectionId, RoutePreset } from "../core/types.ts";
  import type { EditorState } from "../states/editorState.svelte.ts";

  // --- Props ---

  let {
    preset,
    editor,
  }: {
    preset: RoutePreset;
    editor: EditorState;
  } = $props();

  let dialogEl = $state<HTMLDialogElement | null>(null);
  const fs = $derived(editor.fareStage);

  let slotOptions = $derived(
    Object.entries(preset.layerSlots).map(([key, slot]) => ({
      value: key,
      label: slot.name,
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

  $effect(() => {
    const dlg = dialogEl;
    if (!dlg) return;
    if (fs.dialogOpen) {
      if (!dlg.open) {
        dlg.showModal();
      }
    } else if (dlg.open) {
      dlg.close();
    }
  });

  function handleBackdropClick(e: MouseEvent): void {
    if (e.target === dialogEl) {
      fs.closeDialog();
    }
  }
</script>

<!-- 運賃表自動生成 & 停留所ごとのステージ移行設定ダイアログ -->
<dialog
  bind:this={dialogEl}
  class="stage-dialog surface-container border round"
  aria-label="運賃表・連動画像ステージ設定"
  oncancel={(e) => {
    e.preventDefault();
    fs.closeDialog();
  }}
  onclick={handleBackdropClick}
>
  <div class="stage-dialog-inner">
    <!-- ヘッダー -->
    <header class="row wrap dialog-header">
      <h2 class="dialog-title max no-margin">
        <i aria-hidden="true">table_chart</i>
        <span>運賃表・ステージ移行設定</span>
      </h2>

      {#if slotOptions.length > 1}
        <div class="header-slot-dropdown">
          <FieldDropdown
            value={fs.targetSlotKey}
            options={slotOptions}
            ariaLabel="対象の連動画像枠"
            full={true}
            onchange={(val) => {
              fs.targetSlotKey = val;
            }}
          />
        </div>
      {/if}

      <button
        type="button"
        class="circle transparent small no-margin"
        aria-label="閉じる"
        onclick={() => fs.closeDialog()}
      >
        <i aria-hidden="true">close</i>
      </button>
    </header>

    <!-- セクション切替タブ -->
    <div class="tab-bar" role="tablist" aria-label="ステージ設定メニュー">
      <button
        type="button"
        role="tab"
        aria-selected={fs.activeTab === "transitions"}
        class={fs.activeTab === "transitions"
          ? "primary small no-margin"
          : "border small no-margin"}
        onclick={() => (fs.activeTab = "transitions")}
      >
        <i aria-hidden="true">alt_route</i>
        <span>
          停留所ごとのステージ移行 (<span class="mono-num"
            >{fs.transitionCount}</span
          >)
        </span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={fs.activeTab === "builder"}
        class={fs.activeTab === "builder"
          ? "primary small no-margin"
          : "border small no-margin"}
        onclick={() => (fs.activeTab = "builder")}
      >
        <i aria-hidden="true">auto_awesome</i>
        <span>運賃表画像を自動生成・一括読込</span>
      </button>
    </div>

    <!-- 本体スクロール領域 -->
    <div class="dialog-body">
      {#if fs.activeTab === "transitions"}
        <!-- 1. 停留所ごとのステージ移行一覧 -->
        <div class="row wrap toolbar-row">
          {#if !editor.isSingleDirectionRoute}
            <div class="dir-group" role="group" aria-label="対象方向">
              {#each ["outbound", "inbound"] as DirectionId[] as dir (dir)}
                <button
                  type="button"
                  class={fs.targetDirection === dir
                    ? "primary small no-margin"
                    : "border small no-margin"}
                  aria-pressed={fs.targetDirection === dir}
                  onclick={() => (fs.targetDirection = dir)}
                >
                  {preset.directions[dir].label}
                </button>
              {/each}
            </div>
          {/if}

          <FieldFileButton
            label="手持ち画像を一括追加"
            icon="upload_file"
            accept="image/*"
            multiple={true}
            disabled={editor.isConverting}
            variant="border small"
            onselect={(files) => void fs.importStageImageFiles(files)}
          />

          <button
            type="button"
            class="border small no-margin"
            disabled={fs.candidateStageIds.length === 0 ||
              fs.stopAssignments.length === 0}
            title="登録済みのステージ画像を始発から終点まで均等間隔の停留所へ自動配置します"
            onclick={() => fs.applyEvenDistribution()}
          >
            <i aria-hidden="true">auto_fix_high</i>
            <span>均等に割り振る</span>
          </button>

          <button
            type="button"
            class="border small no-margin"
            disabled={fs.candidateStageIds.length === 0 ||
              fs.stopAssignments.length === 0}
            title="始発から1停留所進むごとに次のステージへ移行するよう設定します"
            onclick={() => fs.applyStepwiseDistribution()}
          >
            <i aria-hidden="true">format_list_numbered</i>
            <span>1停留所ずつ進める</span>
          </button>

          {#if !editor.isSingleDirectionRoute && fs.hasOppositeTransitions}
            <button
              type="button"
              class="border small no-margin"
              disabled={fs.stopAssignments.length === 0}
              title={`${oppositeDirectionLabel}に設定したステージ切替区間をもとに逆順で設定します`}
              onclick={() => fs.applyMirrorFromOpposite()}
            >
              <i aria-hidden="true">swap_horiz</i>
              <span>{oppositeDirectionLabel}から逆順反映</span>
            </button>
          {/if}

          <button
            type="button"
            class="border small no-margin"
            disabled={fs.transitionCount === 0}
            onclick={() => fs.clearCurrentDirectionAssignments()}
          >
            <i aria-hidden="true">ink_eraser</i>
            <span>すべて解除</span>
          </button>
        </div>

        {#if editor.sortedImageAssets.length === 0}
          <article class="surface-container-low border round small-padding">
            <p class="small-text no-margin">
              ステージ画像がまだ登録されていません。「運賃表画像を自動生成・一括読込」タブから自動生成するか、「手持ち画像を一括追加」から読み込んでください。
            </p>
            <div class="small-space"></div>
            <button
              type="button"
              class="primary small no-margin"
              onclick={() => (fs.activeTab = "builder")}
            >
              <i aria-hidden="true">auto_awesome</i>
              <span>運賃表を自動生成する</span>
            </button>
          </article>
        {/if}

        {#if fs.stopAssignments.length === 0}
          <p class="small-text muted-text">
            この方向にはまだ停留所が登録されていません。先に「運行」からダイヤ読込または停留所追加を行ってください。
          </p>
        {:else}
          <p class="small-text muted-text no-margin">
            運賃が変わる停留所だけ画像を選ぶと、次の切替停留所まで自動的にそのステージ画像が引き継がれます。
          </p>

          <div class="stop-stage-list">
            {#each fs.stopAssignments as row (row.stopId)}
              <div
                class={[
                  "stop-stage-row surface-container-low round",
                  row.isTransition && "is-transition",
                ]}
              >
                <span class="chip tiny border no-margin mono-num">
                  #{row.stopIndex + 1}
                </span>
                <span class="stop-label bold truncate">{row.stopName}</span>

                <div class="stage-select-wrap">
                  <FieldDropdown
                    value={row.explicitImageId}
                    options={stageImageOptions}
                    ariaLabel={`${row.stopName} のステージ移行設定`}
                    full={true}
                    onchange={(val) => fs.assignStopStage(row.stopIndex, val)}
                  />
                </div>

                <span
                  class={row.isTransition
                    ? "chip tiny primary no-margin effective-chip"
                    : "chip tiny border no-margin effective-chip muted-chip"}
                  title={`この停留所で表示: ${row.effectiveLabel}`}
                >
                  <span class="truncate">
                    {row.isTransition
                      ? `移行: ${row.effectiveLabel}`
                      : `継続: ${row.effectiveLabel}`}
                  </span>
                </span>
              </div>
            {/each}
          </div>
        {/if}
      {:else}
        <!-- 2. 運賃表ステージ画像の自動生成ビルダー -->
        <div class="builder-stack">
          <div class="builder-top-grid">
            <div class="field label border small no-margin">
              <input
                id="fare-stage-count"
                name="fareStageCount"
                type="number"
                class="mono-num"
                min={MIN_FARE_STAGE_COUNT}
                max={MAX_FARE_STAGE_COUNT}
                value={fs.builderConfig.stageCount}
                onchange={(e) => {
                  fs.setStageCount(e.currentTarget.value);
                  e.currentTarget.value = String(fs.builderConfig.stageCount);
                }}
              />
              <label for="fare-stage-count">ステージ数 (1〜12)</label>
            </div>

            <FieldDropdown
              value={String(fs.builderConfig.columns)}
              label="横の列数"
              full={true}
              options={[
                { value: "2", label: "2 列" },
                { value: "3", label: "3 列（標準）" },
                { value: "4", label: "4 列" },
              ]}
              onchange={(val) => fs.setColumns(Number(val))}
            />

            <FieldDropdown
              value={fs.builderConfig.styleMode}
              label="描画スタイル"
              full={true}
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

            <div class="field label border small no-margin">
              <input
                id="fare-unit-suffix"
                name="fareUnitSuffix"
                type="text"
                bind:value={fs.builderConfig.unitSuffix}
              />
              <label for="fare-unit-suffix">単位</label>
            </div>
          </div>

          <!-- 運賃区分と初乗り・加算額 -->
          <div class="surface-container-low round small-padding category-box">
            <div class="row wrap">
              <span class="small-text bold max">
                運賃区分（大人・子供・まめ等）
              </span>
              <button
                type="button"
                class="border small no-margin"
                disabled={fs.builderConfig.categories.length >= 4}
                onclick={() => fs.addCategory()}
              >
                <i aria-hidden="true">add</i>
                <span>区分を追加</span>
              </button>
              <button
                type="button"
                class="border small no-margin"
                onclick={() => fs.recalculateFromStep()}
              >
                <i aria-hidden="true">calculate</i>
                <span>初乗り＋加算額で全ステージ再計算</span>
              </button>
            </div>

            {#each fs.builderConfig.categories as cat, cIdx (cat.id)}
              <div class="category-row">
                <div class="field label border small no-margin">
                  <input
                    id={`fare-cat-label-${cat.id}`}
                    name={`fareCatLabel_${cat.id}`}
                    type="text"
                    bind:value={cat.label}
                  />
                  <label for={`fare-cat-label-${cat.id}`}>区分名</label>
                </div>
                <div class="field label border small no-margin">
                  <input
                    id={`fare-cat-base-${cat.id}`}
                    name={`fareCatBase_${cat.id}`}
                    type="number"
                    class="mono-num"
                    min="0"
                    step="10"
                    value={cat.baseFare}
                    onchange={(e) => {
                      fs.setCategoryLinearFare(
                        cIdx,
                        "baseFare",
                        e.currentTarget.value,
                      );
                      e.currentTarget.value = String(cat.baseFare);
                    }}
                  />
                  <label for={`fare-cat-base-${cat.id}`}>初乗り</label>
                </div>
                <div class="field label border small no-margin">
                  <input
                    id={`fare-cat-step-${cat.id}`}
                    name={`fareCatStep_${cat.id}`}
                    type="number"
                    class="mono-num"
                    min="0"
                    step="10"
                    value={cat.stepFare}
                    onchange={(e) => {
                      fs.setCategoryLinearFare(
                        cIdx,
                        "stepFare",
                        e.currentTarget.value,
                      );
                      e.currentTarget.value = String(cat.stepFare);
                    }}
                  />
                  <label for={`fare-cat-step-${cat.id}`}>加算額</label>
                </div>
                <button
                  type="button"
                  class="circle transparent small no-margin"
                  disabled={fs.builderConfig.categories.length <= 1}
                  aria-label={`${cat.label} を削除`}
                  onclick={() => fs.removeCategory(cIdx)}
                >
                  <i aria-hidden="true">delete</i>
                </button>
              </div>
            {/each}
          </div>

          <!-- 各ステージの個別金額テーブル -->
          <div class="surface-container-low round small-padding matrix-box">
            <span class="small-text bold">
              ステージ別の金額（個別変更もできます）
            </span>
            <div class="matrix-scroll">
              <table class="fare-matrix-table">
                <thead>
                  <tr>
                    <th>区分</th>
                    {#each stageNumbers as stNo (stNo)}
                      <th class="mono-num">ステージ {stNo}</th>
                    {/each}
                  </tr>
                </thead>
                <tbody>
                  {#each fs.builderConfig.categories as cat, cIdx (cat.id)}
                    <tr>
                      <td class="bold">{cat.label}</td>
                      {#each stageNumbers as stNo, sIdx (stNo)}
                        <td>
                          <div class="field border small no-margin cell-input">
                            <input
                              id={`fare-stage-cell-${cat.id}-${stNo}`}
                              name={`fareStageCell_${cat.id}_${stNo}`}
                              type="number"
                              class="mono-num"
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

          <div class="row wrap builder-actions">
            <FieldFileButton
              label="手持ちのステージ画像を一括読込"
              icon="upload_file"
              accept="image/*"
              multiple={true}
              disabled={fs.isGenerating || editor.isConverting}
              variant="border"
              onselect={(files) => void fs.importStageImageFiles(files)}
            />
            <span class="max"></span>
            <button
              type="button"
              class="primary no-margin"
              disabled={fs.isGenerating || editor.isConverting}
              onclick={() => void fs.generateAndApplyFareStages()}
            >
              <i aria-hidden="true">
                {fs.isGenerating ? "sync" : "auto_awesome"}
              </i>
              <span>
                {fs.isGenerating
                  ? "運賃表画像を生成中..."
                  : `${fs.builderConfig.stageCount} ステージ分の運賃表を生成して LCD に配置`}
              </span>
            </button>
          </div>
        </div>
      {/if}
    </div>
  </div>
</dialog>

<style>
  .builder-actions {
    align-items: center;
    gap: 0.5rem;
  }

  .builder-stack {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .builder-top-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
    gap: 0.55rem;
  }

  .category-box,
  .matrix-box {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
  }

  .category-row {
    display: grid;
    grid-template-columns:
      minmax(7rem, 1.4fr) repeat(2, minmax(5.5rem, 1fr))
      auto;
    align-items: center;
    gap: 0.45rem;
  }

  .cell-input {
    min-inline-size: 5.2rem;
  }

  .dialog-body {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: 0.65rem;
    min-block-size: 0;
    padding-block-end: 0.25rem;
    overflow-y: auto;
  }

  .dialog-header {
    align-items: center;
    gap: 0.5rem;
  }

  .dialog-title {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1.05rem;
    font-weight: 700;
  }

  .dir-group {
    display: inline-flex;
    gap: 0.25rem;
  }

  .effective-chip {
    max-inline-size: 12rem;
  }

  .fare-matrix-table {
    inline-size: 100%;
    border-collapse: collapse;
  }

  .fare-matrix-table th,
  .fare-matrix-table td {
    padding: 0.3rem 0.35rem;
    text-align: left;
    white-space: nowrap;
  }

  .header-slot-dropdown {
    min-inline-size: 11rem;
    max-inline-size: 15rem;
  }

  .matrix-scroll {
    inline-size: 100%;
    overflow-x: auto;
  }

  .muted-chip {
    opacity: 0.78;
  }

  .muted-text {
    opacity: 0.78;
  }

  .stage-dialog:not([open]) {
    display: none;
  }

  .stage-dialog {
    z-index: var(--ank-z-dialog, 100);
    inline-size: min(94vw, 56rem);
    max-inline-size: 56rem;
    max-block-size: 88vh;
    padding: 0;
    overflow: hidden;
  }

  .stage-dialog-inner {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    box-sizing: border-box;
    max-block-size: 88vh;
    padding: 1rem;
  }

  .stage-select-wrap {
    flex: 1 1 14rem;
    min-width: 0;
  }

  .stop-label {
    flex: 0.9 1 8rem;
    min-width: 0;
  }

  .stop-stage-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .stop-stage-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
    padding: 0.4rem 0.6rem;
    border-left: 3px solid transparent;
  }

  .stop-stage-row.is-transition {
    border-left-color: var(--primary);
  }

  .tab-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  .toolbar-row {
    align-items: center;
    gap: 0.4rem;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (max-width: 680px) {
    .category-row {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
