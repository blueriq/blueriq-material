import { HttpClient } from '@angular/common/http';
import { InjectionToken, Injectable, inject } from '@angular/core';
import {
  LiveUpdate,
  LiveUpdateAction,
  LiveUpdatesActions,
  LiveUpdatesConnectionLostAction,
  LiveUpdatesReconnectedAction,
  LiveUpdatesSessionEndedAction,
  LiveUpdatesUserChangedAction,
  PingUpdate,
  TaskAvailableZoneUpdate,
  TaskCompletedUpdate,
  TaskCompletedZoneUpdate,
} from '@blueriq/angular/live-updates';
import { Actions, createEffect, ofType } from '@ngrx/effects';
import { ToastrService } from 'ngx-toastr';
import { Observable, of } from 'rxjs';
import { catchError, map, switchMap, tap } from 'rxjs/operators';

/** The user info endpoint of the Blueriq Gateway, which only answers for a session that is logged in. */
export const GATEWAY_USER_INFO_URL = new InjectionToken<string>('GATEWAY_USER_INFO_URL');

@Injectable()
export class LiveUpdatesEffect {
  private readonly actions$ = inject(Actions);
  private readonly toastrService = inject(ToastrService);
  private readonly http = inject(HttpClient);
  private readonly userInfoUrl = inject(GATEWAY_USER_INFO_URL, { optional: true });


  reconnectedActions$ = createEffect(() => this.actions$.pipe(
    ofType<LiveUpdatesReconnectedAction>(LiveUpdatesActions.RECONNECTED),
    tap(action => this.showReconnectionMessage()),
  ), { dispatch: false });

  connectionLostActions$ = createEffect(() => this.actions$.pipe(
    ofType<LiveUpdatesConnectionLostAction>(LiveUpdatesActions.CONNECTION_LOST),
    tap(action => this.showConnectionLostMessage()),
  ), { dispatch: false });

  sessionEndedActions$ = createEffect(() => this.actions$.pipe(
    ofType<LiveUpdatesSessionEndedAction>(LiveUpdatesActions.SESSION_ENDED),
    switchMap(() => this.isLoggedIn()),
    tap(loggedIn => loggedIn ? this.showLiveUpdatesUnlinkedMessage() : this.showSessionEndedMessage()),
  ), { dispatch: false });

  userChangedActions$ = createEffect(() => this.actions$.pipe(
    ofType<LiveUpdatesUserChangedAction>(LiveUpdatesActions.USER_CHANGED),
    tap(() => this.showUserChangedMessage()),
  ), { dispatch: false });

  liveUpdateAction$ = createEffect(() => this.actions$.pipe(
    ofType<LiveUpdateAction>(LiveUpdatesActions.LIVE_UPDATE_ACTION_NAME),
    tap(action => this.processLiveUpdate(action.liveUpdate)),
  ), { dispatch: false });

  private showReconnectionMessage(): void {
    this.toastrService.info('The connection with the event bus has been reestablished. Reload to get the latest changes.', 'Connection' +
      ' reestablished');
  }

  private showConnectionLostMessage(): void {
    this.toastrService.error('The connection with the event bus is lost. You will not receive live updates while the application is' +
      ' trying to reconnect.', 'Connection lost');
  }

  /** Any answer other than the user info, including a redirect to the login page, means the session is not logged in. */
  private isLoggedIn(): Observable<boolean> {
    if (this.userInfoUrl === null) {
      return of(false);
    }
    return this.http.get<{ name?: unknown } | null>(this.userInfoUrl).pipe(
      map(userInfo => typeof userInfo?.name === 'string'),
      catchError(() => of(false)),
    );
  }

  private showSessionEndedMessage(): void {
    this.toastrService.warning('You are no longer logged in. Log in again to receive the live updates that are meant for you.',
      'Logged out');
  }

  private showLiveUpdatesUnlinkedMessage(): void {
    this.toastrService.warning('Live updates are no longer linked to your login, so the updates meant for you do not arrive.' +
      ' Reload the page to receive them again.', 'Live updates interrupted');
  }

  private showUserChangedMessage(): void {
    this.toastrService.warning('Another user has logged in in this browser. Reload the page to continue as that user.',
      'Logged in as another user');
  }

  private processLiveUpdate(update: LiveUpdate): void {
    if (update instanceof TaskCompletedUpdate) {
      this.toastrService.success(`Task ${ update.taskNameDefaultLanguage } is completed`, 'Task Completed');
    } else if (update instanceof PingUpdate) {
      this.toastrService.success('Ping received');
    } else if (update instanceof TaskCompletedZoneUpdate) {
      this.toastrService.success(`Task ${ this.getTaskDisplayName(update) } is completed`, 'Task Completed');
    } else if (update instanceof TaskAvailableZoneUpdate) {
      this.toastrService.info(`Task ${ this.getTaskDisplayName(update) } is available`, 'Task Available');
    }
  }

  private getTaskDisplayName(update: TaskCompletedZoneUpdate | TaskAvailableZoneUpdate): string {
    // as long as we do not know the language, return the first display name for now or the task name if no display names are found
    return Object.keys(update.taskDisplayNames).length > 0 ? Object.values(update.taskDisplayNames)[0] : update.taskName;
  }
}
