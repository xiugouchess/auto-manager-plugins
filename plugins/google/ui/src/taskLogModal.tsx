import { useEffect } from 'react';
import { bridge } from './bridge';

export function TaskLogModal({ taskId, onClose }: { taskId: string; initialSessionId?: string; title?: string; onClose: () => void }) {
  useEffect(() => {
    void bridge.openTaskLog(taskId, 0).then(onClose);
  }, [taskId, onClose]);
  return null;
}
