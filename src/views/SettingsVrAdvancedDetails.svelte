<script lang="ts">
  // --- Imports ---

  import type { VrOverlayConfig } from "../core/typesRuntime.ts";

  // --- Props ---

  let {
    config = $bindable<VrOverlayConfig>(),
    diagnosticsLogPathInput = $bindable(""),
    openvrDllPathInput = $bindable(""),
    isHeadLocked,
    isBusy,
    onapplyconfig,
    ontogglediagnostics,
    onresetheadlocked,
    onresetoffset,
  }: {
    config: VrOverlayConfig;
    diagnosticsLogPathInput: string;
    openvrDllPathInput: string;
    isHeadLocked: boolean;
    isBusy: boolean;
    onapplyconfig?: () => void;
    ontogglediagnostics?: (enabled: boolean) => void;
    onresetheadlocked?: () => void;
    onresetoffset?: () => void;
  } = $props();
</script>

<!-- VR オーバーレイ詳細微調整アコーディオン -->
<details class="vr-details fill round">
  <summary class="small-text bold settings-summary">
    サイズ・位置・角度・ランタイム詳細設定
  </summary>

  <form
    class="vr-details-body"
    onsubmit={(e) => {
      e.preventDefault();
      onapplyconfig?.();
    }}
  >
    {#if isHeadLocked}
      <div class="tune-grid">
        <div class="field label border small no-margin">
          <input
            id="driver-vr-hud-horizontal-input"
            name="vrHudHorizontalAngleDeg"
            type="number"
            class="mono-num"
            min="0"
            max="60"
            step="1"
            bind:value={config.headLocked.horizontalAngleDeg}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-hud-horizontal-input">
            正面からの横角度 (度)
          </label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-hud-vertical-input"
            name="vrHudVerticalAngleDeg"
            type="number"
            class="mono-num"
            min="-45"
            max="45"
            step="1"
            bind:value={config.headLocked.verticalAngleDeg}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-hud-vertical-input">上下角度 (度)</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-hud-distance-input"
            name="vrHudDistanceM"
            type="number"
            class="mono-num"
            min="0.3"
            max="3"
            step="0.05"
            bind:value={config.headLocked.distanceM}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-hud-distance-input">距離 (m)</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-hud-ray-input"
            name="vrHudRayMaxDistanceM"
            type="number"
            class="mono-num"
            min="0.3"
            max="3"
            step="0.1"
            bind:value={config.headLocked.rayMaxDistanceM}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-hud-ray-input">
            指して操作できる距離 (m)
          </label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-hud-buttons-width-input"
            name="vrHudButtonsWidthM"
            type="number"
            class="mono-num"
            min="0.05"
            max="1"
            step="0.01"
            bind:value={config.headLocked.buttonsWidthM}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-hud-buttons-width-input">
            ボタンの横幅 (m)
          </label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-hud-info-width-input"
            name="vrHudInfoWidthM"
            type="number"
            class="mono-num"
            min="0.05"
            max="1"
            step="0.01"
            bind:value={config.headLocked.infoWidthM}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-hud-info-width-input">
            停留所・時刻欄の横幅 (m)
          </label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-hud-idle-alpha-input"
            name="vrHudIdleAlpha"
            type="number"
            class="mono-num"
            min="0.1"
            max="1"
            step="0.05"
            bind:value={config.headLocked.idleAlpha}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-hud-idle-alpha-input">待機時の不透明度</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-hud-info-alpha-input"
            name="vrHudInfoAlpha"
            type="number"
            class="mono-num"
            min="0.1"
            max="1"
            step="0.05"
            bind:value={config.headLocked.infoAlpha}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-hud-info-alpha-input">
            停留所・時刻欄の不透明度
          </label>
        </div>
      </div>
    {:else}
      <div class="tune-grid">
        <div class="field label border small no-margin">
          <input
            id="driver-vr-width-input"
            name="vrWidthM"
            type="number"
            class="mono-num"
            min="0.08"
            max="0.35"
            step="0.005"
            bind:value={config.widthM}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-width-input">パネル横幅 (m)</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-alpha-input"
            name="vrAlpha"
            type="number"
            class="mono-num"
            min="0.2"
            max="1.0"
            step="0.05"
            bind:value={config.alpha}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-alpha-input">不透明度</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-offset-x-input"
            name="vrOffsetXM"
            type="number"
            class="mono-num"
            min="-0.3"
            max="0.3"
            step="0.01"
            bind:value={config.customOffset.xM}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-offset-x-input">位置 X (m)</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-offset-y-input"
            name="vrOffsetYM"
            type="number"
            class="mono-num"
            min="-0.3"
            max="0.3"
            step="0.01"
            bind:value={config.customOffset.yM}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-offset-y-input">位置 Y (m)</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-offset-z-input"
            name="vrOffsetZM"
            type="number"
            class="mono-num"
            min="-0.3"
            max="0.3"
            step="0.01"
            bind:value={config.customOffset.zM}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-offset-z-input">位置 Z (m)</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-pitch-input"
            name="vrOffsetPitchDeg"
            type="number"
            class="mono-num"
            min="-180"
            max="180"
            step="5"
            bind:value={config.customOffset.pitchDeg}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-pitch-input">傾き Pitch (度)</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-yaw-input"
            name="vrOffsetYawDeg"
            type="number"
            class="mono-num"
            min="-180"
            max="180"
            step="5"
            bind:value={config.customOffset.yawDeg}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-yaw-input">向き Yaw (度)</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-roll-input"
            name="vrOffsetRollDeg"
            type="number"
            class="mono-num"
            min="-180"
            max="180"
            step="5"
            bind:value={config.customOffset.rollDeg}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-roll-input">回転 Roll (度)</label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-ray-max-distance-input"
            name="vrRayMaxDistanceM"
            type="number"
            class="mono-num"
            min="0.05"
            max="3"
            step="0.05"
            bind:value={config.touch.rayMaxDistanceM}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-ray-max-distance-input">
            指して操作できる距離 (m)
          </label>
        </div>

        <div class="field label border small no-margin">
          <input
            id="driver-vr-evade-boost-input"
            name="vrEvadeSortOrderBoost"
            type="number"
            class="mono-num"
            min="0"
            max="10000"
            step="10"
            bind:value={config.evadeSortOrderBoost}
            disabled={isBusy}
            onchange={() => onapplyconfig?.()}
          />
          <label for="driver-vr-evade-boost-input">
            自動退避時 優先度ブースト
          </label>
        </div>
      </div>
    {/if}

    <div class="row gesture-row surface-container round small-padding">
      <div class="max gesture-meta">
        <div class="small-text bold">診断モード</div>
      </div>
      <label class="switch">
        <input
          id="driver-vr-diagnostics-toggle"
          name="vrDiagnosticsEnabled"
          type="checkbox"
          aria-label="実機デバッグ診断モードのON/OFF"
          checked={config.diagnosticsEnabled}
          disabled={isBusy}
          onchange={(e) => ontogglediagnostics?.(e.currentTarget.checked)}
        />
        <span></span>
      </label>
    </div>

    <div class="field label border small no-margin">
      <input
        id="driver-vr-diagnostics-log-path-input"
        name="vrDiagnosticsLogPath"
        type="text"
        bind:value={diagnosticsLogPathInput}
        disabled={isBusy}
        onchange={() => onapplyconfig?.()}
      />
      <label for="driver-vr-diagnostics-log-path-input">
        診断ログ出力先ファイルパス（空欄時はファイル出力なし）
      </label>
    </div>

    <div class="field label border small no-margin">
      <input
        id="driver-vr-dll-path-input"
        name="vrOpenvrDllPath"
        type="text"
        bind:value={openvrDllPathInput}
        disabled={isBusy}
        onchange={() => onapplyconfig?.()}
      />
      <label for="driver-vr-dll-path-input">
        OpenVR ライブラリパス（openvr_api.dll /
        libopenvr_api.so、空欄時は自動検出）
      </label>
    </div>

    <div class="row wrap compact-row">
      <button type="submit" class="primary small action-btn" disabled={isBusy}>
        <i>check</i>
        <span>詳細設定を反映</span>
      </button>
      <button
        type="button"
        class="border small action-btn"
        disabled={isBusy}
        onclick={() =>
          isHeadLocked ? onresetheadlocked?.() : onresetoffset?.()}
      >
        <i>restart_alt</i>
        <span>
          {isHeadLocked ? "位置・大きさを既定値に戻す" : "位置微調整をリセット"}
        </span>
      </button>
    </div>
  </form>
</details>

<style>
  .action-btn {
    margin: 0;
  }

  .compact-row {
    gap: 0.45rem;
  }

  .gesture-meta {
    min-width: 0;
  }

  .gesture-row {
    align-items: center;
    gap: 0.75rem;
  }

  .settings-summary {
    cursor: pointer;
    padding: 0.7rem 0.9rem;
  }

  .tune-grid {
    display: grid;
    gap: 0.65rem;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
  }

  .vr-details-body {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 0 0.9rem 0.9rem;
  }
</style>
