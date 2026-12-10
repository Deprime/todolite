<script lang="ts">
  import { t } from '../../lib/texts';

  interface Props {
    /** 0–100. */
    value: number;
    label?: string;
    class?: string;
  }

  let { value, label = t.common.progress, class: className = '' }: Props = $props();

  const percent = $derived(Math.max(0, Math.min(100, Math.round(value))));
</script>

<div
  class="h-1.5 w-full overflow-hidden rounded-full bg-divider {className}"
  role="progressbar"
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuenow={percent}
  aria-label={label}
>
  <div
    class="h-full rounded-full bg-btn transition-[width] duration-300 ease-out"
    style:width="{percent}%"
  ></div>
</div>
