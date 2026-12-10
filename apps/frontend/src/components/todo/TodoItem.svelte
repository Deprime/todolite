<script lang="ts">
  import { tick } from 'svelte';
  import type { TodoItemDto } from '@todolite/shared';
  import { MAX_TITLE_LENGTH } from '@todolite/shared/constants';
  import { normalizeSingleLine } from '@todolite/shared/utils';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import Trash from '@lucide/svelte/icons/trash';

  import { m } from '../../paraglide/messages.js';
  import IconButton from '../ui/IconButton.svelte';
  import TodoStatusCheckbox from './TodoStatusCheckbox.svelte';

  interface Props {
    item: TodoItemDto;
    /** Слева находится рукоятка для перетаскивания. */
    sortable?: boolean;
    /** Изменения недоступны (например, доступ к списку потерян). */
    disabled?: boolean;
    onToggle(item: TodoItemDto): void;
    onRename(item: TodoItemDto, title: string): void;
    onDelete(item: TodoItemDto): void;
  }

  // Props
  let { item, sortable = true, disabled = false, onToggle, onRename, onDelete }: Props = $props();

  // Текст задачи редактируется прямо в строке: отдельной страницы нет.
  let editing = $state(false);
  let draft = $state('');
  let editInput = $state<HTMLInputElement>();
  let row = $state<HTMLDivElement>();

  const startEdit = async () => {
    if (disabled) return;
    draft = item.title;
    editing = true;
    await tick();
    editInput?.select();
  };

  /** Сохраняет изменённый текст; Esc и удаление сбрасывают `editing`, и тогда ничего не происходит. */
  const commit = () => {
    if (!editing) return;
    editing = false;
    const title = normalizeSingleLine(draft);
    if (title && title !== item.title) onRename(item, title);
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      editing = false;
      editInput?.blur();
    } else if (event.key === 'Enter' && !event.isComposing) {
      // Enter при вводе иероглифов подтверждает составление текста, а не правку.
      event.preventDefault();
      commit();
      editInput?.blur();
    }
  };

  /**
   * Уход фокуса из поля завершает редактирование. Перемещение фокуса на кнопку удаления
   * внутри строки — нет: иначе blur убрал бы кнопку из разметки раньше, чем сработает click.
   */
  const onInputFocusOut = (event: FocusEvent) => {
    if (!row?.contains(event.relatedTarget as Node | null)) commit();
  };

  const remove = () => {
    editing = false;
    onDelete(item);
  };
</script>

<div
  bind:this={row}
  class="todo-row flex items-center gap-1 rounded-xl bg-section py-0.5 pr-0.5 pl-1"
  data-sortable-id={item.id}
>
  {#if editing}
    <!-- Нажатие не уводит фокус из поля: строка остаётся в режиме редактирования до click. -->
    <IconButton
      label={m.list_delete_task()}
      tone="danger"
      onpointerdown={(event) => event.preventDefault()}
      onclick={remove}
    >
      <Trash size={20} aria-hidden="true" />
    </IconButton>
  {:else}
    <TodoStatusCheckbox status={item.status} onclick={() => onToggle(item)} {disabled} />
  {/if}

  <div class="min-w-0 flex-1 py-1">
    {#if editing}
      <input
        bind:this={editInput}
        bind:value={draft}
        class="h-10 w-full rounded-lg bg-canvas px-2 text-sm/snug ring-2 ring-btn/40 outline-none"
        maxlength={MAX_TITLE_LENGTH}
        enterkeyhint="done"
        aria-label={m.list_edit_task()}
        onkeydown={onKeydown}
        onfocusout={onInputFocusOut}
      />
    {:else}
      <button
        type="button"
        class="w-full py-2 text-left text-sm/snug wrap-break-word
         {item.status === 'done' ? 'text-muted line-through' : ''}"
        title={m.common_edit()}
        {disabled}
        onclick={startEdit}
      >
        {item.title}
      </button>
    {/if}
  </div>

  {#if sortable}
    <button
      type="button"
      class="flex h-10 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-hint active:text-link disabled:opacity-40"
      data-drag-handle
      aria-label={m.list_drag_handle()}
      {disabled}
    >
      <GripVertical size={18} aria-hidden="true" />
    </button>
  {/if}
</div>

<style>
  /* Соседние строки плавно уступают место; перетаскиваемая следует за пальцем без задержки. */
  .todo-row {
    transition:
      transform 160ms ease-out,
      background-color 150ms ease-out;
  }
  .todo-row:global(.is-dragging) {
    position: relative;
    z-index: 10;
    transition: none;
    background-color: var(--app-surface);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
  }
  .todo-row:global(.is-settling) {
    transition: transform 160ms ease-out;
  }
</style>
