from django.urls import path

from .views import AlbumView, ArtistView, LyricsView, RadioView, SearchSong, SuggestView

urlpatterns = [
    path('search', SearchSong.as_view()),
    path('suggest', SuggestView.as_view()),
    path('artist/<str:item_id>', ArtistView.as_view()),
    path('album/<str:item_id>', AlbumView.as_view()),
    path('lyrics/<str:item_id>', LyricsView.as_view()),
    path('radio/<str:item_id>', RadioView.as_view()),
]
