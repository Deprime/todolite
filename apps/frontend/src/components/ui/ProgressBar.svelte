<script lang="ts">
  import { m } from '../../paraglide/messages.js';

  interface Props {
    /** 0–100. */
    value: number;
    label?: string;
    class?: string;
  }

  let { value, label, class: className = '' }: Props = $props();

  // Значение по умолчанию — производное: текст задаётся один раз при создании компонента и иначе
  // не следовал бы за сменой языка интерфейса.
  const accessibleLabel = $derived(label ?? m.common_progress());

  const percent = $derived(Math.max(0, Math.min(100, Math.round(value))));
</script>

<div
  class="h-1.5 w-full overflow-hidden rounded-full bg-divider {className}"
  role="progressbar"
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuenow={percent}
  aria-label={accessibleLabel}
>
  <div
    class="h-full rounded-full bg-btn transition-[width] duration-300 ease-out"
    style:width="{percent}%"
  ></div>
</div>
