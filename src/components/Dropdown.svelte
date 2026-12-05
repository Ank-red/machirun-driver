<script lang="ts" generics="T">
  // --- Props ---

  let {
    value = $bindable(),
    options,
    label,
    ariaLabel,
    disabled = false,
    full = false,
    onchange,
  }: {
    value: T;
    options: { value: T; label: string }[];
    label?: string;
    ariaLabel?: string;
    disabled?: boolean;
    full?: boolean;
    onchange?: (val: T) => void;
  } = $props();

  // --- Local UI State ---

  let containerEl = $state<HTMLDivElement | null>(null);
  let isOpen = $state<boolean>(false);
  let openUpward = $state<boolean>(false);

  /** 現在選択されている項目の表示ラベル */
  let selectedLabel = $derived(
    options.find((opt) => opt.value === value)?.label ?? String(value ?? ""),
  );

  // --- Handlers ---

  function updateDirection(): void {
    if (!containerEl) return;
    const rect = containerEl.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    openUpward = spaceBelow < 240 && rect.top > spaceBelow;
  }

  function toggleOpen(): void {
    if (disabled) return;
    if (!isOpen) {
      updateDirection();
    }
    isOpen = !isOpen;
  }

  function selectItem(nextVal: T): void {
    isOpen = false;
    if (nextVal === value) return;
    value = nextVal;
    onchange?.(nextVal);
  }

  function handleWindowPointerDown(event: PointerEvent): void {
    if (!isOpen) return;
    const target = event.target;
    if (target instanceof Node && containerEl?.contains(target)) {
      return;
    }
    isOpen = false;
  }

  function handleWindowKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape" && isOpen) {
      isOpen = false;
    }
  }
</script>

<svelte:window
  onpointerdown={handleWindowPointerDown}
  onkeydown={handleWindowKeyDown}
/>

<!-- カスタムドロップダウン（BeerCSS 統一デザイン & a11y 準拠） -->
<div
  bind:this={containerEl}
  class="dropdown-container"
  class:full-width={full}
>
  {#if label}
    <span class="dropdown-label">{label}</span>
  {/if}

  <button
    type="button"
    class="border small dropdown-button"
    aria-label={ariaLabel ?? label}
    aria-haspopup="listbox"
    aria-expanded={isOpen}
    {disabled}
    onclick={toggleOpen}
  >
    <span class="dropdown-sizer">
      <span class="dropdown-text">{selectedLabel}</span>
      {#each options as opt, i (`${String(opt.value)}-${i}`)}
        <span class="dropdown-ghost" aria-hidden="true">{opt.label}</span>
      {/each}
    </span>
    <i class="dropdown-arrow" class:rotated={isOpen}>arrow_drop_down</i>
  </button>

  {#if isOpen}
    <div
      class="dropdown-panel surface-container elevate"
      class:open-up={openUpward}
      role="listbox"
      aria-label={ariaLabel ?? label}
    >
      {#each options as opt, i (`${String(opt.value)}-${i}`)}
        <button
          type="button"
          class="dropdown-option"
          class:selected={opt.value === value}
          role="option"
          aria-selected={opt.value === value}
          onclick={() => selectItem(opt.value)}
        >
          <span class="max truncate">{opt.label}</span>
          {#if opt.value === value}
            <i class="tiny primary-text">check</i>
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .dropdown-arrow {
    flex-shrink: 0;
    transition: transform 0.15s ease;
  }

  .dropdown-arrow.rotated {
    transform: rotate(180deg);
  }

  .dropdown-button {
    align-items: center;
    display: inline-flex;
    gap: 0.45rem;
    justify-content: space-between;
    margin: 0;
    max-width: 100%;
    min-width: 0;
    padding-inline: 0.85rem 0.55rem;
    width: 100%;
  }

  .dropdown-container {
    display: inline-flex;
    flex-direction: column;
    max-width: 100%;
    min-width: 0;
    position: relative;
  }

  .dropdown-container.full-width {
    display: flex;
    flex: 1 1 0%;
    width: 100%;
  }

  .dropdown-ghost {
    height: 0;
    pointer-events: none;
    user-select: none;
    visibility: hidden;
  }

  .dropdown-label {
    font-size: 0.75rem;
    margin-bottom: 0.25rem;
    opacity: 0.82;
    overflow: hidden;
    padding-left: 0.25rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dropdown-option {
    align-items: center;
    background: transparent;
    block-size: auto;
    border: none;
    border-radius: 0.4rem;
    box-shadow: none;
    color: inherit;
    cursor: pointer;
    display: flex;
    font-size: 0.85rem;
    gap: 0.5rem;
    inline-size: 100%;
    justify-content: space-between;
    line-height: 1.3;
    margin: 0;
    min-block-size: 2.2rem;
    overflow: hidden;
    padding: 0.45rem 0.75rem;
    text-align: left;
    text-transform: none;
  }

  .dropdown-option::after,
  .dropdown-option::before {
    content: none;
    display: none;
  }

  .dropdown-option:hover {
    background-color: rgba(128, 128, 128, 0.16);
  }

  .dropdown-option.selected {
    background-color: rgba(16, 111, 16, 0.2);
    font-weight: 600;
  }

  .dropdown-panel {
    border: 1px solid rgba(128, 128, 128, 0.26);
    border-radius: 0.55rem;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    inset-block-start: calc(100% + 0.3rem);
    inset-inline-start: 0;
    max-block-size: 16rem;
    min-inline-size: 100%;
    overflow-y: auto;
    padding: 0.35rem;
    position: absolute;
    z-index: 150;
  }

  .dropdown-panel.open-up {
    inset-block-end: calc(100% + 0.3rem);
    inset-block-start: auto;
  }

  .dropdown-sizer {
    display: inline-grid;
    flex: 1;
    min-width: 0;
    text-align: left;
  }

  .dropdown-text,
  .dropdown-ghost {
    grid-area: 1 / 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .truncate {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
