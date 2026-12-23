import { supabase } from './supabase';

export const sendChatMessage = async (alertId, message) => {
  const { data, error } = await supabase.functions.invoke('chat-messages', {
    body: {
      action: 'send',
      alert_id: alertId,
      message,
    },
  });
  if (error) throw new Error(error.message || 'Failed to send message.');
  if (!data?.success) throw new Error(data?.error || 'Failed to send message.');
  return data.message;
};

export const getChatMessages = async (alertId) => {
  const { data, error } = await supabase.functions.invoke('chat-messages', {
    body: { action: 'get', alert_id: alertId },
  });
  if (error) throw new Error(error.message || 'Failed to load messages.');
  if (!data?.success) throw new Error(data?.error || 'Failed to load messages.');
  return data.messages || [];
};

export const subscribeToChat = (alertId, onMessage) => {
  const channel = supabase
    .channel(`chat-${alertId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'chat_messages',
        filter: `alert_id=eq.${alertId}`,
      },
      (payload) => onMessage(payload.new),
    )
    .subscribe();

  return () => supabase.removeChannel(channel);
};
