import { supabase } from './supabase.js';
import { apiRequest } from './apiRequest.js';

export const isDirectRoom = (roomId) => roomId.startsWith('dm_');

const toParticipant = ({ id, name, full_name: fullName, email, role }) => ({ id, name: name || fullName, email, role });

/** Call records. The database fills in the host, the times and the duration, and checks who may see a room. */
export const callApi = {
  async startCall({ roomId, roomTitle, callType, caller }) {
    const { data, error } = await supabase
      .from('call_history')
      .insert({
        room_id: roomId,
        room_title: roomTitle,
        call_type: callType,
        caller_name: caller.full_name,
        caller_email: caller.email,
        participants: [toParticipant(caller)],
        status: 'ongoing'
      })
      .select()
      .single();
    if (error) throw new Error('The call could not be started. Check your connection and try again.');
    return data;
  },

  /** Keeps the record alive while people are connected. Returns false once the call is over. */
  async keepAlive(callId, participants) {
    const { data, error } = await supabase
      .from('call_history')
      .update({ participants: participants.map(toParticipant) })
      .eq('id', callId)
      .eq('status', 'ongoing')
      .select('id');
    if (error) throw error;
    return data.length > 0;
  },

  async endCall(callId, participants) {
    const { error } = await supabase
      .from('call_history')
      .update({ status: 'ended', ...(participants && { participants: participants.map(toParticipant) }) })
      .eq('id', callId)
      .eq('status', 'ongoing');
    if (error) throw error;
  },

  /** Calls in progress in every room this person can use. */
  async getOngoingCalls() {
    const { error: closeError } = await supabase.rpc('close_stale_calls');
    if (closeError) throw closeError;
    const { data, error } = await supabase.from('call_history').select('*').eq('status', 'ongoing').order('started_at');
    if (error) throw error;
    return data;
  },

  async getCallHistory(roomId, limit = 50) {
    const { data, error } = await supabase
      .from('call_history')
      .select('*')
      .eq('room_id', roomId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return data;
  },

  /** Servers that help two devices find each other. Without them only simple networks connect. */
  async getIceServers() {
    try {
      return (await apiRequest('/calls/ice-servers')).iceServers;
    } catch (err) {
      console.warn('[Call] Relay settings are unavailable, using direct connections only:', err.message);
      return [{ urls: 'stun:stun.l.google.com:19302' }];
    }
  }
};
