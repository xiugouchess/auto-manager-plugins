import { useCallback, useEffect, useRef, useState } from 'react';
import { notify } from '../notifications';
import { bridge } from './bridge';

export type TaskLogOpenError = {
  taskId: string;
  workerIndex: number;
  message: string;
};

export function useOpenTaskLog() {
  const mountedRef = useRef(true);
  const inFlightRef = useRef<Set<string>>(new Set());
  const [openingTaskId, setOpeningTaskId] = useState('');
  const [logOpenError, setLogOpenError] = useState<TaskLogOpenError | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearLogOpenError = useCallback(() => {
    if (mountedRef.current) {
      setLogOpenError(null);
    }
  }, []);

  const openTaskLog = useCallback(async (taskId: string, workerIndex = 0): Promise<boolean> => {
    const normalizedId = (taskId || '').trim();
    if (!normalizedId) {
      return false;
    }
    if (inFlightRef.current.has(normalizedId)) {
      return false;
    }
    inFlightRef.current.add(normalizedId);
    if (mountedRef.current) {
      setOpeningTaskId(normalizedId);
      setLogOpenError(null);
    }
    try {
      await bridge.openTaskLog(normalizedId, workerIndex);
      return true;
    } catch (err) {
      if (!mountedRef.current) {
        return false;
      }
      const message = (err as Error).message || '打开任务日志失败';
      setLogOpenError({ taskId: normalizedId, workerIndex, message });
      notify.error(message);
      return false;
    } finally {
      inFlightRef.current.delete(normalizedId);
      if (mountedRef.current) {
        setOpeningTaskId((current) => (current === normalizedId ? '' : current));
      }
    }
  }, []);

  const retryOpenTaskLog = useCallback(() => {
    if (!logOpenError) {
      return;
    }
    void openTaskLog(logOpenError.taskId, logOpenError.workerIndex);
  }, [logOpenError, openTaskLog]);

  return {
    openTaskLog,
    openingTaskId,
    logOpenError,
    clearLogOpenError,
    retryOpenTaskLog,
  };
}
