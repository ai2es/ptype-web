/** What the data dot says for each combination of HRRR fields and precipitation-type forecasts. */
export const AVAILABILITY = {
  both: { colour: 'green', text: 'HRRR fields and precipitation type available' },
  hrrr: { colour: 'yellow', text: 'HRRR fields only: no precipitation-type forecast for this hour' },
  ptype: { colour: 'yellow', text: 'Precipitation type only: the HRRR fields are not on NOAA’s bucket' },
  none: { colour: 'red', text: 'No data for this hour' },
  checking: { colour: 'gray', text: 'Checking what data this hour has…' },
} as const;
