import { describe, expect, it } from 'vitest';
import { coversPoint, locationsCover, pincodeVerdict, serviceAreaCovers, type CoverageLocation, type CoverageVendor } from '@/lib/coverage';
import { parseLatLng } from '@/lib/location';
import { haversine } from '@/lib/assignmentRules';

const pin = { lat: 17.431, lng: 78.401 };
const near: CoverageVendor = { latitude: 17.43, longitude: 78.4, serviceRadiusKm: 10, isActive: true, isAcceptingOrders: true, locationSetAt: new Date() };

describe('whether any bakery covers a delivery pin', () => {
  it('covers a pin inside a radius', () => expect(coversPoint([near], pin)).toBe(true));
  it('ignores a bakery that has not set its own pin', () => expect(coversPoint([{ ...near, locationSetAt: null }], pin)).toBe(false));

  it('covers a pin exactly on the radius', () => {
    const edge = haversine({ lat: near.latitude!, lng: near.longitude! }, pin);
    expect(coversPoint([{ ...near, serviceRadiusKm: edge }], pin)).toBe(true);
  });

  it('does not cover a pin 28 km away', () => expect(coversPoint([{ ...near, latitude: 17.68 }], pin)).toBe(false));
  it('ignores an inactive bakery', () => expect(coversPoint([{ ...near, isActive: false }], pin)).toBe(false));
  it('ignores a bakery not accepting orders', () => expect(coversPoint([{ ...near, isAcceptingOrders: false }], pin)).toBe(false));
  it('ignores a bakery without coordinates', () => expect(coversPoint([{ ...near, latitude: null, longitude: null }], pin)).toBe(false));
  it('covers nothing with no bakeries', () => expect(coversPoint([], pin)).toBe(false));
});

describe('a whole-city service area, for demos before bakeries are mapped', () => {
  const banjara = { lat: 17.4126, lng: 78.4392 };
  const connaughtPlace = { lat: 28.6315, lng: 77.2167 };
  it('covers any pin inside Hyderabad when the area is set', () => expect(serviceAreaCovers(banjara, 'hyderabad')).toBe(true));
  it('never covers a pin outside Hyderabad', () => expect(serviceAreaCovers(connaughtPlace, 'hyderabad')).toBe(false));
  it('covers nothing when no area is set', () => expect(serviceAreaCovers(banjara, undefined)).toBe(false));
});

describe('the shop\'s own delivery locations', () => {
  const kitchen: CoverageLocation = { latitude: 17.535976, longitude: 78.481781, radiusKm: 5, isActive: true };
  const fourKmAway = { lat: 17.5, lng: 78.481781 };
  const sixKmAway = { lat: 17.482, lng: 78.481781 };

  it('covers a pin inside the radius', () => expect(locationsCover([kitchen], fourKmAway)).toBe(true));
  it('refuses a pin outside the radius', () => expect(locationsCover([kitchen], sixKmAway)).toBe(false));
  it('ignores a location that is switched off', () => expect(locationsCover([{ ...kitchen, isActive: false }], fourKmAway)).toBe(false));
  it('covers a pin any one location reaches', () =>
    expect(locationsCover([{ ...kitchen, latitude: 12.97 }, kitchen], fourKmAway)).toBe(true));
  it('covers nothing with no locations', () => expect(locationsCover([], fourKmAway)).toBe(false));
});

describe('reading coordinates an admin pastes', () => {
  it('reads a plain pair', () => expect(parseLatLng('17.535976, 78.481781')).toEqual({ lat: 17.535976, lng: 78.481781 }));
  it('reads a ?q= maps link', () =>
    expect(parseLatLng('https://www.google.com/maps?q=17.535976,78.481781')).toEqual({ lat: 17.535976, lng: 78.481781 }));
  it('prefers the place pin over the map centre in a place link', () =>
    expect(parseLatLng('https://www.google.com/maps/place/Makers+of+cakes/@17.5118213,78.5108935,17z/data=!3m1!4b1!8m2!3d17.5118213!4d78.5134684'))
      .toEqual({ lat: 17.5118213, lng: 78.5134684 }));
  it('reads the map centre when there is no pin', () =>
    expect(parseLatLng('https://www.google.com/maps/@17.5118213,78.5108935,17z')).toEqual({ lat: 17.5118213, lng: 78.5108935 }));
  it('refuses a short share link with no coordinates', () => expect(parseLatLng('https://share.google/mQF0cY30mOKBC6qXX')).toBeNull());
  it('refuses coordinates off the globe', () => expect(parseLatLng('97.5, 78.4')).toBeNull());
});

describe('what the pincode checker says about a pincode\'s centre', () => {
  const kitchen: CoverageLocation = { latitude: 17.535976, longitude: 78.481781, radiusKm: 5, isActive: true };
  const sixKmAway = { lat: 17.482, lng: 78.481781 };
  const tenKmAway = { lat: 17.446, lng: 78.481781 };

  it('says yes when the centre itself is covered', () => expect(pincodeVerdict(true, [kitchen], sixKmAway)).toBe('yes'));
  it('says partly when the centre is just past a radius', () => expect(pincodeVerdict(false, [kitchen], sixKmAway)).toBe('partly'));
  it('says no when the centre is well outside every radius', () => expect(pincodeVerdict(false, [kitchen], tenKmAway)).toBe('no'));
  it('ignores a paused location for partly', () =>
    expect(pincodeVerdict(false, [{ ...kitchen, isActive: false }], sixKmAway)).toBe('no'));
});
