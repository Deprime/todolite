<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { MAX_ITEMS_PER_LIST, MAX_TITLE_LENGTH } from '@todolite/shared/constants';
  import { normalizeSingleLine } from '@todolite/shared/utils';

  import { m } from '../../paraglide/messages.js';
  import IconButton from '../ui/IconButton.svelte';

  interface Props {
    /** Сколько задач уже в списке. */
    count: number;
    disabled?: boolean;
    onAdd(title: string): void;
  }

  let { count, disabled = false, onAdd }: Props = $props();

  let value = $state('');
  let input = $state<HTMLInputElement>();

  const full = $derived(count >= MAX_ITEMS_PER_LIST);

  /** Добавляет задачу и оставляет поле готовым к вводу следующей. */
  const submit = () => {
    const title = normalizeSingleLine(value);
    if (!title || full || disabled) return;
    onAdd(title);
    value = '';
    input?.focus();
  };

  // Enter при вводе иероглифов подтверждает составление текста, а не отправку.
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && event.isComposing) event.preventDefault();
  };
</script>

<!--
  Полоса ровно ширине колонки приложения, без отрицательных отступов: форма, которая шире
  колонки, на окне шириной до 520 px вылезает за правый край, и в клиентах с обычными полосами
  прокрутки (Telegram Desktop) появляются обе полосы.
-->
<form
  class="sticky bottom-0 mt-auto border-t border-divider bg-header/95 px-2 pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] backdrop-blur"
  onsubmit={(event) => {
    event.preventDefault();
    submit();
  }}
>
  <div class="flex items-center gap-1 rounded-xl bg-section px-3">
    <input
      bind:this={input}
      bind:value
      class="h-11 min-w-0 flex-1 bg-transparent text-sm/snug outline-none placeholder:text-hint"
      maxlength={MAX_TITLE_LENGTH}
      placeholder={full
        ? m.list_limit_reached({ limit: MAX_ITEMS_PER_LIST })
        : m.list_add_placeholder()}
      aria-label={m.list_add_task()}
      enterkeyhint="done"
      autocomplete="off"
      disabled={full || disabled}
      onkeydown={onKeydown}
    />
    <IconButton
      label={m.list_add_task()}
      onclick={submit}
      disabled={!value.trim() || full || disabled}
    >
      <Plus size={20} aria-hidden="true" />
    </IconButton>
  </div>
  {#if count >= MAX_ITEMS_PER_LIST - 5 && !full}
    <p class="mt-1 px-1 text-xs text-hint" aria-live="polite">
      {m.list_task_counter({ count, limit: MAX_ITEMS_PER_LIST })}
    </p>
  {/if}
</form>
