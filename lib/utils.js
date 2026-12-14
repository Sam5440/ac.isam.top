import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

const dateOptions = {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
};

function dateFormatter(options) {
  let formatter;
  return (iso) => {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    formatter ??= new Intl.DateTimeFormat('zh-CN', options);
    return formatter.format(date);
  };
}

export const formatDate = dateFormatter(dateOptions);
export const formatDateTime = dateFormatter({ ...dateOptions, hour: '2-digit', minute: '2-digit', hour12: false });
