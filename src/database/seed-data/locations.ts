import type { DiagoneLocation } from '../../contracts/domain';

/** Austin North is a lab whose own specialist signs the test reports (L1); the rest leave it to the referring doctor. */
// The time zone comes from the column default: every location here is on Central time.
export const diagoneLocations: Omit<DiagoneLocation, 'timeZone'>[] = [
  {
    id: 'dl_austin_s',
    name: 'Diagone Austin South',
    address: {
      line1: '4301 W William Cannon Dr, Suite 210',
      city: 'Austin',
      state: 'TX',
      zip: '78749',
    },
    geo: { lat: 30.2, lng: -97.83 },
    phone: '(512) 555-0140',
    reportSigner: 'referring_doctor',
  },
  {
    id: 'dl_austin_n',
    name: 'Diagone Austin North',
    address: {
      line1: '12221 N MoPac Expy, Suite 300',
      city: 'Austin',
      state: 'TX',
      zip: '78758',
    },
    geo: { lat: 30.41, lng: -97.71 },
    phone: '(512) 555-0188',
    reportSigner: 'lab_specialist',
  },
  {
    id: 'dl_houston',
    name: 'Diagone Houston Galleria',
    address: {
      line1: '5085 Westheimer Rd, Suite 1450',
      city: 'Houston',
      state: 'TX',
      zip: '77056',
    },
    geo: { lat: 29.74, lng: -95.46 },
    phone: '(713) 555-0162',
    reportSigner: 'referring_doctor',
  },
  {
    id: 'dl_dallas',
    name: 'Diagone Dallas Uptown',
    address: {
      line1: '2501 Cedar Springs Rd, Suite 400',
      city: 'Dallas',
      state: 'TX',
      zip: '75201',
    },
    geo: { lat: 32.8, lng: -96.81 },
    phone: '(214) 555-0119',
    reportSigner: 'referring_doctor',
  },
  {
    id: 'dl_okc',
    name: 'Diagone Oklahoma City',
    address: {
      line1: '3366 NW Expressway, Suite 520',
      city: 'Oklahoma City',
      state: 'OK',
      zip: '73112',
    },
    geo: { lat: 35.52, lng: -97.57 },
    phone: '(405) 555-0177',
    reportSigner: 'referring_doctor',
  },
];
