<script lang="ts">
  import type { Component, Snippet } from 'svelte';
  import { fade } from 'svelte/transition';

  import IconButton from './IconButton.svelte';

  /** Иконка пункта меню: любой SVG-компонент, принимающий размер (например, Lucide). */
  export type DropdownIcon = Component<{ size?: number; class?: string; 'aria-hidden'?: 'true' }>;

  export interface DropdownItem {
    label: string;
    icon?: DropdownIcon;
    danger?: boolean;
    disabled?: boolean;
    onSelect(): void;
  }

  interface Props {
    items: DropdownItem[];
    /** Назначение кнопки, открывающей меню (для программ чтения с экрана). */
    label: string;
    /** Содержимое кнопки-триггера. */
    children: Snippet;
    /** Круглая кнопка-иконка вместо обычной. */
    iconTrigger?: boolean;
    align?: 'left' | 'right';
  }

  let { items, label, children, iconTrigger = false, align = 'right' }: Props = $props();

  let open = $state(false);
  let root = $state<HTMLElement>();

  const close = () => (open = false);
  const toggle = () => (open = !open);

  const choose = (item: DropdownItem) => {
    close();
    item.onSelect();
  };

  // Закрывается при любом нажатии вне меню; нажатие по триггеру переключает его в `click`.
  const onPointerDown = (event: PointerEvent) => {
    if (open && root && !root.contains(event.target as Node)) close();
  };
</script>

<svelte:window
  onpointerdown={onPointerDown}
  onkeydown={(event) => event.key === 'Escape' && close()}
/>

<div class="relative" bind:this={root}>
  {#if iconTrigger}
    <IconButton {label} aria-haspopup="menu" aria-expanded={open} onclick={toggle}>
      {@render children()}
    </IconButton>
  {:else}
    <!-- max-w-full: триггер не шире своего места в шапке, иначе длинный текст наезжает на соседей. -->
    <button
      type="button"
      class="flex min-h-10 max-w-full items-center rounded-xl text-left"
      aria-haspopup="menu"
      aria-expanded={open}
      onclick={toggle}
    >
      {@render children()}
    </button>
  {/if}

  {#if open}
    <div
      class="absolute top-full z-40 mt-1 min-w-52 overflow-hidden rounded-xl border border-divider bg-section py-1 shadow-lg {align ===
      'right'
        ? 'right-0'
        : 'left-0'}"
      role="menu"
      transition:fade={{ duration: 100 }}
    >
      {#each items as item (item.label)}
        <button
          type="button"
          role="menuitem"
          class="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm/snug transition-colors duration-150 active:bg-surface disabled:pointer-events-none disabled:opacity-40 {item.danger
            ? 'text-danger'
            : ''}"
          disabled={item.disabled}
          onclick={() => choose(item)}
        >
          {#if item.icon}
            <span class="flex w-5 justify-center" aria-hidden="true">
              <item.icon size={16} />
            </span>
          {:else}
            <span class="w-5" aria-hidden="true"></span>
          {/if}
          {item.label}
        </button>
      {/each}
    </div>
  {/if}
</div>
