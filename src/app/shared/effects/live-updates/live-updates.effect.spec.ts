import type { Mocked } from 'vitest';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  LiveUpdate,
  LiveUpdateAction,
  LiveUpdatesConnectionLostAction,
  LiveUpdatesExpiredAction,
  LiveUpdatesReconnectedAction,
  LiveUpdatesSessionEndedAction,
  LiveUpdatesUserChangedAction,
  PingUpdate,
  TaskAvailableZoneUpdate,
  TaskCompletedUpdate,
  TaskCompletedZoneUpdate,
} from '@blueriq/angular/live-updates';
import { provideMockActions } from '@ngrx/effects/testing';
import { GATEWAY_USER_INFO_URL, LiveUpdatesEffect } from '@shared/effects/live-updates/live-updates.effect';
import { ToastrService } from 'ngx-toastr';
import { Subject } from 'rxjs';

const USER_INFO_URL = '/auth/userInfo';

describe('Live Updates Effect', () => {
  let actions: Subject<any>;
  let effects: LiveUpdatesEffect;
  let toastrServiceSpy: ToastrService;
  let httpTestingController: HttpTestingController;

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  beforeEach(async() => {
    toastrServiceSpy = { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() } as unknown as Mocked<ToastrService>;
    actions = new Subject();

    await TestBed.configureTestingModule({
      providers: [
        LiveUpdatesEffect,
        provideMockActions(() => actions),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: GATEWAY_USER_INFO_URL, useValue: USER_INFO_URL },
        { provide: ToastrService, useValue: toastrServiceSpy },
      ],
    }).compileComponents();
    effects = TestBed.inject(LiveUpdatesEffect);
    httpTestingController = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTestingController.verify();
  });

  it('responds on Notification live update', async () => {
    const action = new LiveUpdateAction(new PingUpdate({ type: 'ping' }));
    effects.liveUpdateAction$.subscribe();
    actions.next(action);

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.success).toHaveBeenCalledWith('Ping received');
  });

  it('responds on TaskCompleted live update', async () => {
    const action = new LiveUpdateAction(new TaskCompletedUpdate({
      type: 'taskCompleted', taskId: 'def-123-abc', taskNameDefaultLanguage: 'Toevoegen' +
        ' Bewijsstukken',
    }));
    effects.liveUpdateAction$.subscribe();
    actions.next(action);

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.success).toHaveBeenCalledWith('Task Toevoegen Bewijsstukken is completed', 'Task Completed');
  });

  it('shows technical name when TaskCompleted live update from Zone has no displayNames', async () => {
    const action = new LiveUpdateAction(new TaskCompletedZoneUpdate({
      type: 'taskCompletedZone', taskName: 'technicalName', taskDisplayNames: {},
    }));
    effects.liveUpdateAction$.subscribe();
    actions.next(action);

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.success).toHaveBeenCalledWith('Task technicalName is completed', 'Task Completed');
  });

  it('shows first display name when TaskCompleted live update from Zone has displayNames', async () => {
    const action = new LiveUpdateAction(new TaskCompletedZoneUpdate({
      type: 'taskCompletedZone',
      taskName: 'technicalName',
      taskDisplayNames: {'en-US': 'Functional name', 'nl-NL': 'Functionele naam'},
    }));
    effects.liveUpdateAction$.subscribe();
    actions.next(action);

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.success).toHaveBeenCalledWith('Task Functional name is completed', 'Task Completed');
  });

  it('shows technical name when TaskAvailable live update from Zone has no displayNames', async () => {
    const action = new LiveUpdateAction(new TaskAvailableZoneUpdate({
      type: 'taskAvailableZone', taskName: 'technicalName', taskDisplayNames: {},
    }));
    effects.liveUpdateAction$.subscribe();
    actions.next(action);

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.info).toHaveBeenCalledWith('Task technicalName is available', 'Task Available');
  });

  it('shows first display name when TaskAvailable live update from Zone has displayNames', async () => {
    const action = new LiveUpdateAction(new TaskAvailableZoneUpdate({
      type: 'taskAvailableZone',
      taskName: 'technicalName',
      taskDisplayNames: {'en-US': 'Functional name', 'nl-NL': 'Functionele naam'},
    }));
    effects.liveUpdateAction$.subscribe();
    actions.next(action);

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.info).toHaveBeenCalledWith('Task Functional name is available', 'Task Available');
  });

  it('does not respond to Unsupported live update', async () => {
    const action = new LiveUpdateAction(new UnknownLiveUpdate());
    effects.liveUpdateAction$.subscribe();
    actions.next(action);

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.info).not.toHaveBeenCalled();
    expect(toastrServiceSpy.success).not.toHaveBeenCalled();
    expect(toastrServiceSpy.warning).not.toHaveBeenCalled();
    expect(toastrServiceSpy.success).not.toHaveBeenCalled();
  });

  class UnknownLiveUpdate implements LiveUpdate {
    readonly type: 'unknown';

    constructor() {
    }
  }

  it('does respond to connection lost', async () => {
    const action = new LiveUpdatesConnectionLostAction();
    effects.connectionLostActions$.subscribe();
    actions.next(action);

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.error).toHaveBeenCalledWith('The connection with the event bus is lost. You will not receive live updates while the application is trying to reconnect.',
      'Connection lost');
  });

  it('does respond to reconnection', async () => {
    const action = new LiveUpdatesReconnectedAction();
    effects.reconnectedActions$.subscribe();
    actions.next(action);

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.info).toHaveBeenCalledWith('The connection with the event bus has been reestablished. Reload to get the latest changes.', 'Connection reestablished');
  });

  it('does not show anything for an expired connection', async () => {
    effects.reconnectedActions$.subscribe();
    effects.connectionLostActions$.subscribe();
    effects.sessionEndedActions$.subscribe();
    effects.userChangedActions$.subscribe();
    effects.liveUpdateAction$.subscribe();

    actions.next(new LiveUpdatesExpiredAction());
    actions.next(new LiveUpdatesExpiredAction());

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.info).not.toHaveBeenCalled();
    expect(toastrServiceSpy.success).not.toHaveBeenCalled();
    expect(toastrServiceSpy.error).not.toHaveBeenCalled();
    expect(toastrServiceSpy.warning).not.toHaveBeenCalled();
  });

  it('does respond to the end of the session when the gateway confirms it', async () => {
    effects.sessionEndedActions$.subscribe();
    actions.next(new LiveUpdatesSessionEndedAction());

    httpTestingController.expectOne(USER_INFO_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.warning).toHaveBeenCalledWith('You are no longer logged in. Log in again to receive the live updates that are meant for you.',
      'Logged out');
  });

  it('does respond to the end of the session when the gateway answers without a user name', async () => {
    effects.sessionEndedActions$.subscribe();
    actions.next(new LiveUpdatesSessionEndedAction());

    httpTestingController.expectOne(USER_INFO_URL).flush({});
    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.warning).toHaveBeenCalled();
  });

  it('does respond to the end of the session when the gateway cannot be reached', async () => {
    effects.sessionEndedActions$.subscribe();
    actions.next(new LiveUpdatesSessionEndedAction());

    httpTestingController.expectOne(USER_INFO_URL).error(new ProgressEvent('error'));
    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.warning).toHaveBeenCalled();
  });

  it('warns that live updates are no longer linked to the login when the gateway still knows the user', async () => {
    effects.sessionEndedActions$.subscribe();
    actions.next(new LiveUpdatesSessionEndedAction());

    httpTestingController.expectOne(USER_INFO_URL).flush({ name: 'Behandelaar' });
    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.warning).toHaveBeenCalledOnce();
    expect(toastrServiceSpy.warning).toHaveBeenCalledWith('Live updates are no longer linked to your login, so the updates meant for' +
      ' you do not arrive. Reload the page to receive them again.', 'Live updates interrupted');
  });

  it('does respond to the end of the session without asking when no gateway user info is provided', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        LiveUpdatesEffect,
        provideMockActions(() => actions),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ToastrService, useValue: toastrServiceSpy },
      ],
    });
    httpTestingController = TestBed.inject(HttpTestingController);
    TestBed.inject(LiveUpdatesEffect).sessionEndedActions$.subscribe();
    actions.next(new LiveUpdatesSessionEndedAction());

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.warning).toHaveBeenCalled();
  });

  it('does respond to a change of user without asking the gateway', async () => {
    effects.userChangedActions$.subscribe();
    actions.next(new LiveUpdatesUserChangedAction('Behandelaar', 'Aanvrager'));

    await vi.advanceTimersByTimeAsync(0);

    expect(toastrServiceSpy.warning).toHaveBeenCalledWith('Another user has logged in in this browser. Reload the page to continue as that user.',
      'Logged in as another user');
  });

});
