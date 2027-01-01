<script lang="ts">
  // --- Imports ---

  import { Accordion, Button, NumberInput, Switch } from "aquarim/svelte";
  import type { VrOverlayConfig } from "../core/typesRuntime.ts";

  // --- Props ---

  let {
    config = $bindable<VrOverlayConfig>(),
    isHeadLocked,
    isBusy,
    onapplyconfig,
    ontogglediagnostics,
    onresetheadlocked,
    onresetoffset,
  }: {
    config: VrOverlayConfig;
    isHeadLocked: boolean;
    isBusy: boolean;
    onapplyconfig?: () => void;
    ontogglediagnostics?: (enabled: boolean) => void;
    onresetheadlocked?: () => void;
    onresetoffset?: () => void;
  } = $props();
</script>

<!-- VR オーバーレイ詳細微調整アコーディオン -->
<Accordion title="サイズ・位置・角度・ランタイム詳細設定" icon="tune">
  <form
    class="aq-stack aq-gap-3"
    onsubmit={(e) => {
      e.preventDefault();
      onapplyconfig?.();
    }}
  >
    {#if isHeadLocked}
      <div class="tune-grid">
        <NumberInput
          bind:value={config.headLocked.horizontalAngleDeg}
          min={0}
          max={60}
          step={1}
          unit="度"
          label="正面からの横角度"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.headLocked.verticalAngleDeg}
          min={-45}
          max={45}
          step={1}
          unit="度"
          label="上下角度"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.headLocked.distanceM}
          min={0.3}
          max={3}
          step={0.05}
          unit="m"
          label="距離"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.headLocked.rayMaxDistanceM}
          min={0.3}
          max={3}
          step={0.1}
          unit="m"
          label="指して操作できる距離"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.headLocked.buttonsWidthM}
          min={0.05}
          max={1}
          step={0.01}
          unit="m"
          label="ボタンの横幅"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.headLocked.infoWidthM}
          min={0.05}
          max={1}
          step={0.01}
          unit="m"
          label="停留所・時刻欄の横幅"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.headLocked.idleAlpha}
          min={0.1}
          max={1}
          step={0.05}
          label="待機時の不透明度"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.headLocked.infoAlpha}
          min={0.1}
          max={1}
          step={0.05}
          label="停留所・時刻欄の不透明度"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
      </div>
    {:else}
      <div class="tune-grid">
        <NumberInput
          bind:value={config.widthM}
          min={0.08}
          max={0.35}
          step={0.005}
          unit="m"
          label="パネル横幅"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.alpha}
          min={0.2}
          max={1}
          step={0.05}
          label="不透明度"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.customOffset.xM}
          min={-0.3}
          max={0.3}
          step={0.01}
          unit="m"
          label="位置 X"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.customOffset.yM}
          min={-0.3}
          max={0.3}
          step={0.01}
          unit="m"
          label="位置 Y"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.customOffset.zM}
          min={-0.3}
          max={0.3}
          step={0.01}
          unit="m"
          label="位置 Z"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.customOffset.pitchDeg}
          min={-180}
          max={180}
          step={5}
          unit="度"
          label="傾き Pitch"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.customOffset.yawDeg}
          min={-180}
          max={180}
          step={5}
          unit="度"
          label="向き Yaw"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.customOffset.rollDeg}
          min={-180}
          max={180}
          step={5}
          unit="度"
          label="回転 Roll"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.touch.rayMaxDistanceM}
          min={0.05}
          max={3}
          step={0.05}
          unit="m"
          label="指して操作できる距離"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
        <NumberInput
          bind:value={config.evadeSortOrderBoost}
          min={0}
          max={10000}
          step={10}
          label="自動退避時 優先度ブースト"
          disabled={isBusy}
          onChange={() => onapplyconfig?.()}
        />
      </div>
    {/if}

    <Switch
      checked={config.diagnosticsEnabled}
      disabled={isBusy}
      label="実機デバッグ診断モード"
      onChange={(checked) => ontogglediagnostics?.(checked)}
    />

    <div class="aq-cluster">
      <Button
        type="submit"
        variant="filled"
        size="sm"
        icon="check"
        disabled={isBusy}
      >
        詳細設定を反映
      </Button>
      <Button
        variant="outlined"
        size="sm"
        icon="restart_alt"
        disabled={isBusy}
        onClick={() =>
          isHeadLocked ? onresetheadlocked?.() : onresetoffset?.()}
      >
        {isHeadLocked ? "位置・大きさを既定値に戻す" : "位置微調整をリセット"}
      </Button>
    </div>
  </form>
</Accordion>

<style>
  .tune-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
    gap: var(--aq-space-3);
  }
</style>
