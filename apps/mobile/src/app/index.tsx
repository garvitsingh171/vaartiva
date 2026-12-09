import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Button, ScrollView, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MeetingRoom } from '../components/meeting-room';
import {
  getAdmission,
  HandoffRequired,
  hasRoomAccess,
  hasSession,
  mediaCredential,
  newMediaConnection,
  confirmMediaHandoff,
  releaseMediaConnection,
  requestAdmission,
  signIn,
  signOut,
  type Admission,
  type MediaCredential,
} from '../lib/api';

export default function HomeScreen() {
  const [authenticated, setAuthenticated] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [meetingId, setMeetingId] = useState('');
  const [invitation, setInvitation] = useState('');
  const [passcode, setPasscode] = useState('');
  const [admission, setAdmission] = useState<Admission | null>(null);
  const [credential, setCredential] = useState<MediaCredential | null>(null);
  const [handoffRevision, setHandoffRevision] = useState<string | null>(null);
  const [activeConnectionId, setActiveConnectionId] = useState<string | null>(null);
  const connectionId = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    const generationRef = generation;
    const requestRef = request;
    void hasSession().then(setAuthenticated);
    return () => {
      generationRef.current++;
      requestRef.current?.abort();
    };
  }, []);
  const leave = useCallback(() => {
    generation.current++;
    request.current?.abort();
    request.current = null;
    if (connectionId.current && meetingId)
      void releaseMediaConnection(meetingId, connectionId.current).catch(() => {});
    connectionId.current = null;
    setActiveConnectionId(null);
    setCredential(null);
  }, [meetingId]);

  const admissionId = admission?.id;
  const admissionMeetingId = admission?.meetingId;
  const admissionStatus = admission?.status;
  useEffect(() => {
    if (
      credential ||
      !admissionId ||
      !admissionMeetingId ||
      (admissionStatus !== 'PENDING' && admissionStatus !== 'ADMITTED')
    )
      return;
    let active = true;
    const refresh = async () => {
      try {
        const row = await getAdmission(admissionMeetingId, admissionId);
        if (active) {
          setAdmission(row);
          if (row.status !== 'ADMITTED') leave();
        }
      } catch {
        if (active) leave();
      }
    };
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [credential, admissionId, admissionMeetingId, admissionStatus, leave]);

  useEffect(() => {
    if (!credential || !meetingId) return;
    let active = true;
    const check = async () => {
      try {
        const authorized = await hasRoomAccess(
          meetingId,
          admissionMeetingId === meetingId ? admissionId : undefined,
        );
        if (active && !authorized) leave();
      } catch {
        if (active) leave();
      }
    };
    const timer = setInterval(() => void check(), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [credential, meetingId, admissionId, admissionMeetingId, leave]);

  async function login() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await signIn(email.trim(), password);
      setPassword('');
      setAuthenticated(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  }
  async function admit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const row = await requestAdmission(invitation.trim(), passcode.trim());
      setAdmission(row);
      setMeetingId(row.meetingId);
      setInvitation('');
      setPasscode('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not request admission.');
    } finally {
      setBusy(false);
    }
  }
  async function join() {
    if (busy || credential || request.current) return;
    const id = ++generation.current;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      connectionId.current ??= (await newMediaConnection(meetingId.trim())).connectionId;
      const result = await mediaCredential(
        meetingId.trim(),
        connectionId.current,
        controller.signal,
      );
      if (generation.current === id && !controller.signal.aborted) {
        setActiveConnectionId(connectionId.current);
        setCredential(result);
      }
    } catch (cause) {
      if (generation.current === id) {
        if (cause instanceof HandoffRequired) setHandoffRevision(cause.revision);
        setError(cause instanceof Error ? cause.message : 'Could not connect.');
      }
    } finally {
      if (request.current === controller) request.current = null;
      setBusy(false);
    }
  }
  async function switchDevice() {
    if (!handoffRevision || !connectionId.current || busy) return;
    setBusy(true);
    setError('');
    try {
      await confirmMediaHandoff(meetingId.trim(), connectionId.current, handoffRevision);
      setHandoffRevision(null);
      const controller = new AbortController();
      const result = await mediaCredential(
        meetingId.trim(),
        connectionId.current,
        controller.signal,
      );
      setActiveConnectionId(connectionId.current);
      setCredential(result);
    } catch (cause) {
      setHandoffRevision(null);
      setError(cause instanceof Error ? cause.message : 'Could not switch devices. Retry joining.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f7f8fa' }}>
      {credential && activeConnectionId ? (
        <MeetingRoom
          meetingId={meetingId}
          credential={credential}
          connectionId={activeConnectionId}
          onLeave={leave}
        />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 24, gap: 14 }}>
          <Text
            accessibilityRole="header"
            style={{ fontSize: 30, fontWeight: '600', color: '#17212f' }}
          >
            Vaartiva
          </Text>
          {!authenticated ? (
            <>
              <Text>Sign in with a verified Vaartiva account.</Text>
              <TextInput
                accessibilityLabel="Email"
                autoCapitalize="none"
                keyboardType="email-address"
                value={email}
                onChangeText={setEmail}
                placeholder="Email"
                style={{ borderWidth: 1, padding: 12 }}
              />
              <TextInput
                accessibilityLabel="Password"
                secureTextEntry
                value={password}
                onChangeText={setPassword}
                placeholder="Password"
                style={{ borderWidth: 1, padding: 12 }}
              />
              <Button title="Sign in" disabled={busy} onPress={() => void login()} />
            </>
          ) : (
            <>
              <Text>
                Use a meeting invitation to request admission, or enter an active meeting ID if you
                are its host.
              </Text>
              <TextInput
                accessibilityLabel="Meeting invitation token"
                autoCapitalize="none"
                value={invitation}
                onChangeText={setInvitation}
                placeholder="Meeting invitation token"
                style={{ borderWidth: 1, padding: 12 }}
              />
              <TextInput
                accessibilityLabel="Meeting passcode"
                keyboardType="number-pad"
                value={passcode}
                onChangeText={setPasscode}
                placeholder="Passcode if required"
                style={{ borderWidth: 1, padding: 12 }}
              />
              <Button
                title="Request admission"
                disabled={busy || !invitation.trim()}
                onPress={() => void admit()}
              />
              {admission ? (
                <Text accessibilityLiveRegion="polite">
                  Admission: {admission.status.toLowerCase()}
                </Text>
              ) : null}
              <TextInput
                accessibilityLabel="Meeting ID"
                autoCapitalize="none"
                value={meetingId}
                onChangeText={setMeetingId}
                placeholder="Meeting ID"
                style={{ borderWidth: 1, padding: 12 }}
              />
              {handoffRevision ? (
                <>
                  <Text>
                    This meeting is connected on another device. Switch it to this device?
                  </Text>
                  <Button
                    title="Switch to this device"
                    disabled={busy}
                    onPress={() => void switchDevice()}
                  />
                  <Button
                    title="Cancel"
                    disabled={busy}
                    onPress={() => {
                      setHandoffRevision(null);
                      connectionId.current = null;
                      setError('');
                    }}
                  />
                </>
              ) : (
                <Button
                  title="Connect to meeting"
                  disabled={
                    busy ||
                    !meetingId.trim() ||
                    (admission !== null && admission.status !== 'ADMITTED')
                  }
                  onPress={() => void join()}
                />
              )}
              <Button
                title="Sign out"
                onPress={() => {
                  leave();
                  void signOut()
                    .then(() => {
                      setAuthenticated(false);
                      setAdmission(null);
                      setMeetingId('');
                    })
                    .catch((cause: unknown) =>
                      setError(cause instanceof Error ? cause.message : 'Could not sign out.'),
                    );
                }}
              />
            </>
          )}
          {busy ? <ActivityIndicator /> : null}
          {error ? (
            <Text accessibilityRole="alert" style={{ color: '#a82020' }}>
              {error}
            </Text>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
