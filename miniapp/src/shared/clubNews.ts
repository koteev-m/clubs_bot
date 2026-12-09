export const clubNewsTopics = [
  { id: 'EVENTS', label: 'Мероприятия и афиши' },
  { id: 'PHOTOS', label: 'Новые фотоотчёты' },
  { id: 'MUSIC', label: 'Музыкальные релизы' },
] as const;

export type NewsTopic = typeof clubNewsTopics[number]['id'];
