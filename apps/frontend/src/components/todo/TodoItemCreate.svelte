<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { MAX_ITEMS_PER_LIST, MAX_TITLE_LENGTH } from '@todolite/shared/constants';
  import { normalizeSingleLine } from '@todolite/shared/utils';

  import { format, t } from '../../lib/texts';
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

<form
  class="sticky bottom-0 -mx-4 mt-auto border-t border-divider bg-header/95 px-4 pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] backdrop-blur"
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
        ? format(t.list.limitReached, { limit: MAX_ITEMS_PER_LIST })
        : t.list.addPlaceholder}
      aria-label={t.list.addTask}
      enterkeyhint="done"
      autocomplete="off"
      disabled={full || disabled}
      onkeydown={onKeydown}
    />
    <IconButton
      label={t.list.addTask}
      onclick={submit}
      disabled={!value.trim() || full || disabled}
    >
      <Plus size={20} aria-hidden="true" />
    </IconButton>
  </div>
  {#if count >= MAX_ITEMS_PER_LIST - 5 && !full}
    <p class="mt-1 px-1 text-xs text-hint" aria-live="polite">
      {format(t.list.taskCounter, { count, limit: MAX_ITEMS_PER_LIST })}
    </p>
  {/if}
</form>
