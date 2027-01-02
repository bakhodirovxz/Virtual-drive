import type { Translate } from '@tosh/i18n';
import { useRef } from 'react';
import licences from '../assets/licences.txt?url';

/** Names and legal texts that must stay word for word, so they are not translated.
 * assets-src/LICENSES.md says where each one comes from. */
const OSM = '© OpenStreetMap contributors';
const OVERTURE = '© OpenStreetMap contributors, Overture Maps Foundation';
const COPERNICUS =
  'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved';
const COPERNICUS_DISCLAIMER =
  'The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30';
const ROCKETBOX = 'Microsoft Rocketbox Avatar Library © 2020 Microsoft, MIT License';

/** The line under every map. It opens the full list of where the map comes from. */
export function Credits({ t }: { t: Translate }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="credits" onClick={() => dialog.current?.showModal()}>
        {OSM}
      </button>
      <dialog ref={dialog} className="panel sources" aria-label={t('sources.title')}>
        <h2>{t('sources.title')}</h2>
        <h3>{t('sources.streets')}</h3>
        <p lang="en">
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            {OSM}
          </a>
        </p>
        <h3>{t('sources.buildings')}</h3>
        <p lang="en">
          <a href="https://docs.overturemaps.org/attribution/" target="_blank" rel="noreferrer">
            {OVERTURE}
          </a>
        </p>
        <p>{t('sources.licence')}</p>
        <h3>{t('sources.heights')}</h3>
        <p lang="en">{COPERNICUS}</p>
        <p lang="en">{COPERNICUS_DISCLAIMER}</p>
        <h3>{t('sources.assets')}</h3>
        <p lang="en">
          <a href={licences} target="_blank" rel="noreferrer">
            {ROCKETBOX}
          </a>
        </p>
        <button type="button" onClick={() => dialog.current?.close()}>
          {t('action.close')}
        </button>
      </dialog>
    </>
  );
}
