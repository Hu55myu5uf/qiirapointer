import { create } from 'zustand';
import { toast } from './toastStore';

/**
 * Posts that are still uploading. The screen that started one can close straight away (like
 * Instagram); a small bar at the top shows progress, and offers Retry if it fails.
 */

export interface UploadJob {
    id: string;
    label: string;
    thumbUri?: string;
    progress: number;               // 0..1
    stage: string;                  // e.g. "Uploading video 1 of 2"
    status: 'running' | 'failed';
    error?: string;
}

type Runner = (report: (progress: number, stage?: string) => void) => Promise<void>;

interface UploadState {
    jobs: UploadJob[];
    /** Goes up each time a post finishes, so feeds can refresh */
    completed: number;
    start: (label: string, run: Runner, thumbUri?: string, doneText?: string) => void;
    retry: (id: string) => void;
    dismiss: (id: string) => void;
}

const runners = new Map<string, { run: Runner; doneText: string }>();

export const useUploadStore = create<UploadState>((set, get) => {
    const execute = async (id: string) => {
        const entry = runners.get(id);
        if (!entry) return;
        const patch = (p: Partial<UploadJob>) => set(s => ({ jobs: s.jobs.map(j => j.id === id ? { ...j, ...p } : j) }));
        patch({ status: 'running', error: undefined, progress: 0, stage: 'Preparing…' });
        try {
            await entry.run((progress, stage) => patch({ progress: Math.max(0, Math.min(1, progress)), ...(stage ? { stage } : {}) }));
            runners.delete(id);
            set(s => ({ jobs: s.jobs.filter(j => j.id !== id), completed: s.completed + 1 }));
            toast.success(entry.doneText);
        } catch (e: any) {
            const msg = e?.response?.data?.error || e?.response?.data?.message || e?.message || 'Upload failed';
            patch({ status: 'failed', error: msg });
        }
    };

    return {
        jobs: [],
        completed: 0,
        start: (label, run, thumbUri, doneText = 'Posted') => {
            const id = `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            runners.set(id, { run, doneText });
            set(s => ({ jobs: [...s.jobs, { id, label, thumbUri, progress: 0, stage: 'Preparing…', status: 'running' }] }));
            execute(id);
        },
        retry: (id) => execute(id),
        dismiss: (id) => {
            runners.delete(id);
            set(s => ({ jobs: s.jobs.filter(j => j.id !== id) }));
        },
    };
});
