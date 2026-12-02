import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';

import en from '../../public/i18n/en.json';
import { App } from './app';
import { IscApiService } from './api/isc-api.service';
import { SailpointPluginService } from './core/sailpoint-plugin.service';
import { activateTranslations, provideTranslateTesting } from './testing/i18n.testing';
import { pluginStub } from './testing/plugin-context.testing';

describe('App', () => {
  async function render(plugin: ReturnType<typeof pluginStub>, deprecated: string[] = []) {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        provideTranslateTesting(),
        MessageService,
        { provide: SailpointPluginService, useValue: plugin },
        { provide: IscApiService, useValue: { deprecatedEndpoints: signal(deprecated) } },
      ],
    });
    await TestBed.compileComponents();
    activateTranslations();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows tenant and user once connected', async () => {
    const el = await render(pluginStub({ isOrgAdmin: true }));
    expect(el.textContent).toContain('acme');
    expect(el.textContent).toContain('Test User');
    expect(el.textContent).toContain(en.status.ready);
    expect(el.querySelector('[data-testid="standalone"]')).toBeNull();
    expect(el.textContent).toContain(en.nav.sources);
    expect(el.textContent).toContain(en.nav.schedules);
    expect(el.textContent).toContain(en.nav.aggregationTasks);
    expect(el.textContent).toContain(en.nav.running);
  });

  it('explains standalone mode when the handshake fails', async () => {
    const el = await render(pluginStub(null));
    expect(el.querySelector('[data-testid="standalone"]')).not.toBeNull();
    expect(el.textContent).toContain(en.status.failed);
  });

  it('surfaces deprecated API versions reported by the server', async () => {
    const el = await render(pluginStub({ isOrgAdmin: true }), ['listSources']);
    expect(el.textContent).toContain('Some API versions this plugin uses are deprecated: listSources');
  });
});
