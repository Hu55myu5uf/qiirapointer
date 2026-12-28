import React from 'react';

/**
 * Browser version of the date / time picker (used by the admin website): a normal HTML date or
 * date-and-time box. Same props as @react-native-community/datetimepicker's inline picker.
 */
type Mode = 'date' | 'time' | 'datetime';
type Props = {
    value: Date;
    mode?: Mode;
    minimumDate?: Date;
    maximumDate?: Date;
    onChange?: (event: { type: 'set' | 'dismissed' }, date?: Date) => void;
    [key: string]: any;
};

const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toInput = (d: Date, mode: Mode) =>
    mode === 'date' ? dayOf(d) : mode === 'time' ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : `${dayOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function fromInput(v: string, mode: Mode, base: Date): Date | null {
    if (!v) return null;
    if (mode === 'time') {
        const [h, m] = v.split(':').map(Number);
        const d = new Date(base);
        d.setHours(h || 0, m || 0, 0, 0);
        return d;
    }
    const [datePart, timePart] = v.split('T');
    const [y, mo, da] = datePart.split('-').map(Number);
    const [h, mi] = (timePart || '00:00').split(':').map(Number);
    const d = new Date(y, (mo || 1) - 1, da || 1, h || 0, mi || 0, 0, 0);
    return isNaN(d.getTime()) ? null : d;
}

export default function DateTimePicker({ value, mode = 'date', minimumDate, maximumDate, onChange }: Props) {
    const type = mode === 'date' ? 'date' : mode === 'time' ? 'time' : 'datetime-local';
    return React.createElement('input', {
        type,
        value: toInput(value, mode),
        min: minimumDate ? toInput(minimumDate, mode) : undefined,
        max: maximumDate ? toInput(maximumDate, mode) : undefined,
        onChange: (e: any) => {
            const d = fromInput(e.target.value, mode, value);
            if (d) onChange?.({ type: 'set' }, d);
        },
        style: {
            fontSize: 16, padding: '10px 12px', borderRadius: 10, border: '1px solid #8886',
            margin: '8px 0', fontFamily: 'inherit', background: 'transparent', color: 'inherit', colorScheme: 'light dark',
        },
    });
}

/** Not used in the browser (screens show the inline picker instead); kept so imports work. */
export const DateTimePickerAndroid = {
    open: (_: any) => {},
    dismiss: (_: any) => {},
};
