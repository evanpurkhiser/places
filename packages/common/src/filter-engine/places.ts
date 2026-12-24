import {areaAttributes} from './attributes/area.ts';
import {pinAttributes} from './attributes/pin.ts';
import {defineFilterEngine, type FilterEngineDefinition} from './definitions.ts';
import {has} from './filters/has.ts';
import {id} from './filters/id.ts';
import {location} from './filters/location.ts';
import {open} from './filters/open.ts';
import {savedBy} from './filters/saved-by.ts';
import {saved} from './filters/saved.ts';
import {source} from './filters/source.ts';
import {tag} from './filters/tag.ts';
import {address, name, notes} from './filters/text.ts';
import {point} from './functions/point.ts';
import {radius} from './functions/radius.ts';
import {rect} from './functions/rect.ts';
import {sector} from './functions/sector.ts';
import {degrees} from './values/degrees.ts';
import {distance} from './values/distance.ts';
import {duration} from './values/duration.ts';
import {geographicPoint} from './values/geographic-point.ts';
import {geographicPredicate} from './values/geographic-predicate.ts';
import {latitude} from './values/latitude.ts';
import {longitude} from './values/longitude.ts';
import {property} from './values/property.ts';
import {saveDate} from './values/save-date.ts';
import {tagName} from './values/tag-name.ts';
import {textLiteral} from './values/text-literal.ts';
import {text} from './values/text.ts';
import {time} from './values/time.ts';
import {uuid} from './values/uuid.ts';

/**
 * Complete shared definition of the Places query language.
 *
 * Both hosts prepare queries against this catalog. The server adds resolvers
 * and SQL compilers with `implementFilterEngine`.
 */
export const placeFilterEngineDefinition = defineFilterEngine({
  values: {
    text,
    uuid,
    textLiteral,
    tagName,
    property,
    distance,
    duration,
    saveDate,
    time,
    degrees,
    longitude,
    latitude,
    geographicPoint,
    geographicPredicate,
  },
  filters: {id, tag, source, saved, savedBy, name, address, notes, has, location, open},
  functions: {point, radius, rect, sector},
  attributes: {...pinAttributes, ...areaAttributes},
} satisfies FilterEngineDefinition);
