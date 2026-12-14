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
  let buttonEl = $state<HTMLButtonElement | null>(null);
  let panelEl = $state<HTMLDivElement | null>(null);
  let isOpen = $state<boolean>(false);
  let activeIndex = $state<number>(0);
  let panelStyle = $state<string>("");

  /** 現在選択されている項目の表示ラベル */
  let selectedLabel = $derived(
    options.find((opt) => opt.value === value)?.label ?? String(value ?? ""),
  );

  // --- Portal Action & Positioning ---

  /**
   * モーダル内 overflow-y: auto 等によるクリップを回避するためパネルを body 直下へ配置する
   */
  function portal(node: HTMLElement): { destroy: () => void } {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  function updatePanelPosition(): void {
    if (!buttonEl) return;
    const rect = buttonEl.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const gap = 5;
    const spaceBelow = viewportH - rect.bottom - gap;
    const spaceAbove = rect.top - gap;
    const shouldOpenUp = spaceBelow < 240 && spaceAbove > spaceBelow;
    const availableHeight = shouldOpenUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(96, Math.min(256, availableHeight - 8));
    const minWidth = Math.min(rect.width, Math.max(120, viewportW - 16));
    const maxWidth = Math.max(minWidth, viewportW - 16);
    const left = Math.max(8, Math.min(rect.left, viewportW - minWidth - 8));
    const verticalRule = shouldOpenUp
      ? `bottom: ${Math.max(8, viewportH - rect.top + gap)}px; top: auto;`
      : `top: ${Math.max(8, rect.bottom + gap)}px; bottom: auto;`;

    panelStyle = `${verticalRule} left: ${left}px; min-width: ${minWidth}px; max-width: ${maxWidth}px; max-height: ${maxHeight}px;`;
  }

  $effect(() => {
    if (!isOpen) return;
    updatePanelPosition();

    const selectedIdx = options.findIndex((opt) => opt.value === value);
    activeIndex = selectedIdx >= 0 ? selectedIdx : 0;

    const focusActiveOption = (): void => {
      const buttons =
        panelEl?.querySelectorAll<HTMLButtonElement>('[role="option"]');
      buttons?.[activeIndex]?.focus();
    };

    const handleViewportChange = (event: Event): void => {
      if (
        event.type === "scroll" &&
        event.target instanceof Node &&
        panelEl?.contains(event.target)
      ) {
        return;
      }
      updatePanelPosition();
    };

    // メニュー展開中のキー操作が背後の車載器ステップ進行等と競合しないようキャプチャ段階で捕捉する
    const handleCaptureKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        isOpen = false;
        buttonEl?.focus();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        if (options.length > 0) {
          activeIndex = (activeIndex + 1) % options.length;
          focusActiveOption();
        }
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        if (options.length > 0) {
          activeIndex = (activeIndex - 1 + options.length) % options.length;
          focusActiveOption();
        }
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        const chosen = options[activeIndex];
        if (chosen !== undefined) {
          selectItem(chosen.value);
        } else {
          isOpen = false;
        }
        buttonEl?.focus();
      }
    };

    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("keydown", handleCaptureKeyDown, true);

    return () => {
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("keydown", handleCaptureKeyDown, true);
    };
  });

  // --- Handlers ---

  function toggleOpen(): void {
    if (disabled) return;
    if (!isOpen) {
      updatePanelPosition();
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
    if (
      target instanceof Node &&
      (containerEl?.contains(target) || panelEl?.contains(target))
    ) {
      return;
    }
    isOpen = false;
  }
</script>

<svelte:window onpointerdown={handleWindowPointerDown} />

<!-- カスタムドロップダウン（BeerCSS 統一デザイン & a11y 準拠） -->
<div bind:this={containerEl} class="dropdown-container" class:full-width={full}>
  {#if label}
    <span class="dropdown-label">{label}</span>
  {/if}

  <button
    bind:this={buttonEl}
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
      bind:this={panelEl}
      use:portal
      data-field-dropdown-panel
      class="dropdown-panel surface-container elevate"
      style={panelStyle}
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
          onmouseenter={() => (activeIndex = i)}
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
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    overflow-y: auto;
    padding: 0.35rem;
    position: fixed;
    z-index: 2000;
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
